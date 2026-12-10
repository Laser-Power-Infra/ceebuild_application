# Where "lot" / "lots" / "Lot no" appears – survey 08-12-2026 (before any change)

Counts: 275 files, 1936 lines (whole word, case-insensitive).

## 1. Text users see (labels, titles, help, translations, prompts, PDFs) – 617 lines

```
src/app/(ops)/accounts/bill-match/page.tsx:55:        sub={`Every Tally T06 bill matched to its challans: galvaniser = challan (black sent) / received (lot links) / bill, on ${v.basis === 'BLACK' ? 'black' : 'galvanised'} weight${v.basisPen
src/app/(ops)/accounts/bill-match/page.tsx:125:                {r.matchedChallans.length > 0 && <div className="text-[10px] text-slate-500">{r.legacy?.state === 'LINKED' ? 'receipts' : 'lots'}: {r.matchedChallans.join(', ')}</div>}
src/app/(ops)/accounts/jw-orders/page.tsx:134:        <p className="mt-2 text-xs text-slate-500">Gain = (galvanised kg billed − black kg sent for the order to that galvaniser in the {d.settings.windowDays} days before the bill) / black kg
src/app/(ops)/accounts/mapping/page.tsx:49:        sub={`Opening cost as on ${oc.asOn} for every open order (app cost items before that date: indent → PO → inward, galvanising lots, contractor work, freight), the Tally cost centre per o
src/app/(ops)/accounts/statutory-checks/page.tsx:242:              <Td>{r.kind === 'GALV_LOT' ? 'Galvanising lot' : r.kind === 'ZINC' ? 'Zinc issued' : 'Job work'}</Td>
src/app/(ops)/dispatch/unbilled/page.tsx:49:        sub={`Every lot that left the factory (app dispatches and challans, gate sheet OUT, Tally delivery notes / job-work OUT) is checked against a Tally sales invoice dated up to ${s.invoiceDay
src/app/(ops)/dispatch/unbilled/page.tsx:59:        <Kpi label="Unbilled lots" value={d.tallyFrom ? sum.lots : '–'} sub={d.tallyFrom ? `${(sum.kg / 1000).toFixed(1)} MT${money ? ` · ₹${rs(sum.value)}` : ''}` : 'Tally sales not loaded'}
src/app/(ops)/dispatch/unbilled/page.tsx:62:        <Kpi label="Billed / returned / marked" value={d.rows.length - sum.lots} sub={sum.autoNew ? `${sum.autoNew} matched by the rules, recorded on the next run` : undefined} href={q({ v: 'DONE'
src/app/(ops)/dispatch/unbilled/page.tsx:67:        title={`${VIEW_LABEL[v]} – ${rows.length} lot(s)`}
src/app/(ops)/factory/galvanising/challans/page.tsx:54:      <TemplateHeader screen="FAC-01" title={`${c.direction === 'OUT' ? `Galvanising out – lot ${f.lotNo ?? '(not numbered)'} · challan` : 'Galvanising in – challan'} ${c.challanNo
src/app/(ops)/factory/galvanising/challans/page.tsx:81:        title={c.direction === 'OUT' ? `QAP checks – fabrication, fab lot ${c.challanNo}` : `QAP checks – galvanizing inspection, GI lot ${c.challanNo}`}
src/app/(ops)/factory/galvanising/challans/page.tsx:86:        {lz && <Tile label="Zinc required (approved norm)" value={kg(lz.zincKg)} href="#zinc-lines" sub={lz.warning ?? (lz.fromSnapshot ? 'norm version kept on this lot' : 'norm in forc
src/app/(ops)/factory/galvanising/challans/page.tsx:87:        {lz && <Tile label="Zinc lying with galvaniser (unadjusted)" value={kg(lz.withGalvaniser.lyingKg)} sub={lz.withGalvaniser.dueKg ? `${kg(lz.withGalvaniser.dueKg)} kg still due fr
src/app/(ops)/factory/galvanising/challans/page.tsx:115:        <Card id="zinc-lines" title={`Zinc to send – ${lz.galvaniser ?? 'galvaniser'} · lot ${c.challanNo}`}>
src/app/(ops)/factory/galvanising/challans/page.tsx:121:            {!lz.lines.length && <tr><td className={td} colSpan={6}>No items on this lot yet.</td></tr>}
src/app/(ops)/factory/galvanising/challans/page.tsx:137:        <Card title="Zinc review – sent vs actual pick-up against the norm (per lot)">
src/app/(ops)/factory/galvanising/challans/page.tsx:138:          <Table head={['OUT lot', 'Galvaniser', 'Black kg', 'Galv kg', 'Pick-up %', 'Norm %', 'Zinc required kg', 'Zinc sent kg']} min={700}>
src/app/(ops)/factory/galvanising/challans/page.tsx:201:              <Link href="/factory/galvanising/receive" className="font-semibold text-blue-700 underline">Step-by-step receive (lot → type → size → length → weigh → accept / 
src/app/(ops)/factory/galvanising/challans/page.tsx:267:      <TemplateHeader screen="FAC-01" title="Galvanising out / in – challans" sub="Out: lot from items cleared at 4.1, zinc on the same challan, weighbridge, vehicle · In: receipt a
src/app/(ops)/factory/galvanising/challans/page.tsx:269:        <Link href="/factory/galvanising" className="text-blue-700 underline">← lots &amp; zinc</Link>
src/app/(ops)/factory/galvanising/challans/page.tsx:282:          { key: 'OUT', label: 'Out (lots)', tone: 'info' },
src/app/(ops)/factory/galvanising/challans/page.tsx:289:          { key: 'challan', label: 'Lot / challan' },
src/app/(ops)/factory/galvanising/challans/page.tsx:304:            challan: `${lots.get(r.id) ? `${lots.get(r.id)} · ` : ''}${r.challanNo}`,
src/app/(ops)/factory/galvanising/challans/page.tsx:318:                {lots.get(r.id) ? <span className="mr-1 rounded bg-blue-50 px-1 text-blue-900">{lots.get(r.id)}</span> : null}
src/app/(ops)/factory/galvanising/challans/page.tsx:396:        <p className="mt-1 text-xs text-slate-500">A new or changed slab is pending until an Admin approves it; Galvanising OUT uses the latest approved slab of that galvaniser on the 
src/app/(ops)/factory/galvanising/page.tsx:11:export const metadata = { title: 'Galvanising lots & zinc · Ceebuild' };
src/app/(ops)/factory/galvanising/receive/page.tsx:27:        <Link href="/factory/galvanising/receive" className="text-sm text-blue-700 underline">← pick another lot</Link>
src/app/(ops)/factory/galvanising/receive/page.tsx:35:      <TemplateHeader screen="FAC-01" title="Galvanising receive – step by step" sub="Step 1 of 4: pick the lot and the galvaniser's IN challan" help={S.help} />
src/app/(ops)/factory/galvanising/receive/page.tsx:37:        <Link href="/factory/galvanising" className="text-blue-700 underline">← lots &amp; zinc</Link>
src/app/(ops)/factory/galvanising/receive/page.tsx:44:      {!lots.length && <p className="rounded bg-slate-50 p-3 text-sm text-slate-600">No open lot – every piece sent has come back.</p>}
src/app/(ops)/factory/galvanising/receive/page.tsx:49:              <span className="rounded bg-blue-50 px-2 py-0.5 text-base font-bold text-blue-900">{l.lotNo ?? 'No lot no.'}</span>
src/app/(ops)/factory/job-worker-stock/page.tsx:59:            <thead><tr>{['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'GI received kg', 'Black due kg', 'Zinc required kg', 'Zinc issued kg', 'Zinc due kg', 'Actual zi
src/app/(ops)/factory/job-worker-stock/page.tsx:63:                  <td className={ds.td}>{b.party}</td><td className={ds.td}>{b.lots} ({b.openLots})</td><td className={ds.td}>{kg(b.blackSentKg)}</td><td className={ds.td}>{kg(b.blackReturn
src/app/(ops)/factory/job-worker-stock/page.tsx:70:          <p className="text-xs text-slate-500">From Galvanising OUT / IN challans linked on <Link className="text-blue-700 underline" href="/execution/galvanising">Galvanising lots</Link>;
src/app/(ops)/factory/job-worker-stock/page.tsx:72:      ) : <p className="text-sm text-red-700">Galvanising lots could not be read.</p>}
src/app/(ops)/factory/lot-test-manual/page.tsx:4:export const metadata = { title: 'Lot Test Manual · Ceebuild' };
src/app/(ops)/factory/production/page.tsx:34:        <p className="text-xs text-slate-500">Pick an order to record its QAP fabrication checks (per piece / joint / fab lot).</p>
src/app/(ops)/factory/rm-inward/page.tsx:50:      <Tabs base="/factory/rm-inward" active={tab} tabs={[['entry', 'Inward entry'], ['receipts', 'Receipts & notes'], ['reviews', 'Puja decides (lots)'], ['checklist', 'Incoming checklist (IS)']]
src/app/(ops)/factory/rm-inward/page.tsx:109:          <p className="text-xs text-slate-600">Heat no.: type it from the TC, or upload the TC on Mill TCs – the heat nos are read from it (AI, cached per file) and the receipt&apos;s incoming
src/app/(ops)/factory/rm-inward/page.tsx:175:        { key: 'PUJA', label: 'Lots – Puja decides', tone: 'due' },
src/app/(ops)/factory/rm-inward/page.tsx:187:        { key: 'lots', label: 'Section × length × pcs' },
src/app/(ops)/factory/rm-inward/page.tsx:295:      exportName="rm-lots-puja-decides"
src/app/(ops)/factory/rm-inward/page.tsx:296:      empty="No lot is waiting for Puja."
src/app/(ops)/factory/rm-inward/page.tsx:299:        { key: 'lot', label: 'Lot' },
src/app/(ops)/factory/rm-inward/page.tsx:308:          lot: r.lot ? `${r.lot.sectionLabel ?? r.lot.sectionKey} – ordered ${r.lot.orderedLengthMm}, measured ${r.lot.measuredLengthMm} mm × ${r.lot.nos}` : `lot #${r.lotId}`,
src/app/(ops)/factory/rm-inward/page.tsx:311:        cells: { receipt: <>{r.lot?.receipt.receiptNo}<div className="text-xs text-slate-500">{r.lot?.receipt.supplier} · {r.lot?.receipt.order.poNumber}</div></> },
src/app/(ops)/factory/rm-inward/page.tsx:317:            <button name="decision" value="REJECT" className="h-8 rounded bg-red-600 px-3 text-sm font-semibold text-white">Reject whole lot</button>
src/app/(ops)/factory/scrap/page.tsx:89:            <label className="text-sm"><input type="checkbox" name="squareConfirm" /> No square bar pieces in this lot</label>
src/app/(ops)/factory/stock/page.tsx:105:            noun={['lot', 'lots']}
src/app/(ops)/factory/stock/page.tsx:125:            {tr(lang, 'Total', 'कुल')}: {tot.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg · {tot.pcs.toLocaleString('en-IN')} {tr(lang, 'pcs', 'पीस')} · {tot.rows} {tr(l
src/app/(ops)/factory/stock/page.tsx:126:            {list.length > 300 ? <span className="muted" style={{ fontWeight: 400 }}> · {tr(lang, 'first 300 lots listed', 'पहले 300 लॉट')}</span> : null}
src/app/(ops)/factory/stores/page.tsx:250:          <input name="lotNo" placeholder="Lot / heat" className={`${field} w-28`} />
src/app/(ops)/finance/ready-stock/page.tsx:31:        {r.provisional && <div className="rounded bg-amber-50 p-2 text-sm text-amber-900"><b>{PROVISIONAL_NOTE}.</b> Start {r.start.split('-').reverse().join('-')}{t.takeoverDate ? '' : ' (earli
src/app/(ops)/finance/review/order/page.tsx:151:            <span className={ds.muted}>Direct</span> <b className="tabular-nums">₹{rs(directSum)}</b> · <span className={ds.muted}>Lot-wise</span> <b className="tabular-nums">₹{rs(costSum
src/app/(ops)/finance/review/order/page.tsx:164:          filter={show === 'SALE' ? 'sales reaching this order' : show === 'COST' ? 'cost lines (direct + lot-wise)' : show === 'DIRECT' ? 'cost tied by our PO no. / challan' : `all lines: sal
src/app/(ops)/finance/review/order/page.tsx:188:              <Pill tone={l.how === 'DIRECT' ? 'blue' : 'amber'}>{l.how === 'DIRECT' ? 'Direct' : 'Lot-wise'}</Pill> <span className={ds.muted}>{l.basis}</span>
src/app/(ops)/finance/review/page.tsx:120:          <span className="text-xs text-slate-600">{rows.length} order(s). Direct % = cost tied by our PO no. / challan; the rest is lot-wise (the month&apos;s cost over the orders whose lots went o
src/app/(ops)/finance/review/page.tsx:146:            <b>Carried forward</b> (cost of a month with no lot out goes to the next month with output): {r.carried.map((c) => `${c.from} → ${c.to} ₹${lakh(c.amount)} L`).join(' · ') || 'none'}
src/app/(ops)/home/page.tsx:270:            value={unb?.summary ? `${unb.summary.lots} lots` : '–'}
src/app/(ops)/inspection/page.tsx:52:  const pendingTests = (t: typeof chem) => (t ? t.lots.filter((l) => l.status !== 'PASS').length : 0);
src/app/(ops)/inspection/page.tsx:70:  const pending: Record<View, string> = { offer: 'orders ready', tc: 'to annex', qap: 'on file', report: 'calls open', log: 'call lines', chem: 'lots open / failed', mech: 'lots open / failed', calibrati
src/app/(ops)/inspection/page.tsx:108:          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'The offer is the call letter to the client with Annexure A and the Internal TC annexed. It cannot be raised while the QAP is
src/app/(ops)/inspection/page.tsx:195:            <b>{l.lotNo}</b> · {l.poNumber} · {l.sectionLabel} · {l.current ? <Chip s="amber">{tr(lang, `Current lot – as on ${dmy(tests.today)}`, 'चालू लॉट')}</Chip> : `${dmy(l.from)
src/app/(ops)/inspection/page.tsx:200:          <Card icon="qc" title={`${tr(lang, kind === 'CHEM' ? 'Chemical tests' : 'Mechanical tests', kind === 'CHEM' ? 'केमिकल टेस्ट' : 'मैकेनिकल टेस्ट')
src/app/(ops)/inspection/page.tsx:207:            {!tests.setUp && <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'Lab tests are not set up on the server yet (migration 20261205120000_lab_tests) – lots are shown, saving wo
src/app/(ops)/inspection/page.tsx:209:              <Link aria-selected={t === 'open'} href={q({ t: 'open' })}>{tr(lang, 'Open lots', 'खुले लॉट')} ({open.length})</Link>
src/app/(ops)/inspection/page.tsx:218:              <select name="order" defaultValue={f.order} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All orders', 'सभी ऑर्डर')}</option>{opts(tests.lots.map(
src/app/(ops)/inspection/page.tsx:219:              <select name="section" defaultValue={f.section} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All sections', 'सभी सेक्शन')}</option>{opts(tests.
src/app/(ops)/inspection/page.tsx:220:              <select name="week" defaultValue={f.week} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All weeks', 'सभी सप्ताह')}</option>{opts(tests.lots.map(
src/app/(ops)/inspection/page.tsx:254:                {!open.length && <p className="small muted">{tr(lang, 'No open lot.', 'कोई खुला लॉट नहीं।')}</p>}
src/app/(ops)/inspection/page.tsx:260:                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark', 'मार्क'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Lot', 'लॉट'), tr(lang, 'Pcs', 'पीस'), '
src/app/(ops)/inspection/page.tsx:268:                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Sample', 'सैंपल'), tr(lang, 'Heat', 'हीट'), tr(lang, 'Values', 'वैल्यू'), tr(lang, 'Source', 'स्रोत')
src/app/(ops)/inspection/page.tsx:284:                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Heat(s)', 'हीट'), tr(lang, 'Why', 'क्यों'), tr(lang, 'Status', 'स्थिति')]}
src/app/(ops)/inspection/page.tsx:286:                empty={tr(lang, 'Every lot has a confirmed mill TC for its own heat.', 'हर लॉट का मिल TC है।')}
src/app/(ops)/inspection/page.tsx:292:                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Failed sample', 'फेल सैंपल'), 'NCR', '']}
src/app/(ops)/inspection/page.tsx:300:                empty={tr(lang, 'No failed lot.', 'कोई फेल लॉट नहीं।')}
src/app/(ops)/inspection/page.tsx:303:            <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Lots close every Monday 00:00 (ISO week) per order + section; the running week is the current lot, open for tests at once.
src/app/(ops)/plan/page.tsx:137:          {t.awaiting41 > 0 && <TodoRow s="amber" avatar="4.1" avatarBg="var(--warn)" title={`${t.awaiting41} lot(s) waiting release 4.1`} href="/factory/qc" button={tr(lang, 'Open', 'खोलें')} />}
src/app/(ops)/plan/page.tsx:172:        <Mod href="/factory/lot-test-manual" icon="qc">{tr(lang, 'Lot test manual', 'टेस्ट मैनुअल')}</Mod>
src/app/(ops)/planning/register/page.tsx:27:              {['PO / planning ref', 'Client', 'State', 'App order', 'Lots', 'Lines', 'Required MT', 'To be confirmed', 'Qty split unclear', 'kg/m differs from IS', 'Last planning'].map((h) => (
src/app/(ops)/planning/register/page.tsx:43:                <td className="px-2 py-1 text-right">{r.lots}</td>
src/app/(ops)/production/daily/map/page.tsx:16:          <h2 className="mb-1 font-semibold">Additional-supply lots (short supply)</h2>
src/app/(ops)/production/daily/map/page.tsx:18:            <thead><tr className="text-left text-slate-500"><th className="p-1">Lot</th><th className="p-1">Order</th><th className="p-1">Invoice</th><th className="p-1">Cause</th><th className
src/app/(ops)/purchase/home/page.tsx:84:          info={<>Steel required on the RM indents of live orders, Issued + Draft (Puja 06-12-2026). Ordered includes POs placed by mail; received = lots not rejected at standard kg. Legacy indents (o
src/app/(ops)/purchase/home/page.tsx:133:            head={['Receipt', 'Date', 'Supplier', 'Order', 'Draft indent', 'Lots', 'Kg', 'State', '']}
src/app/(ops)/purchase/home/page.tsx:134:            rows={draftRcpts.map((r) => [r.receiptNo, r.date, r.supplier ?? '–', <Lnk key="o" href={`/orders/${r.orderId}?tab=indent`}>{r.poNumber}</Lnk>, r.indents.join(', '), r.lots, kg(r.kg), r.
src/app/(ops)/purchase/page.tsx:69:        <span className="small">{rs.reduce((t, r) => t + r.pcs, 0).toLocaleString('en-IN')} {tr(lang, 'pcs', 'पीस')} · {rs.length} {tr(lang, 'lots', 'लॉट')}</span>
src/app/(ops)/purchase/page.tsx:85:      {held.length > 0 && <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'On hold, not in Free', 'होल्ड, फ्री में नहीं')}: {mt(kg(held))} · {held.length
src/app/(ops)/purchase/page.tsx:106:        head={[tr(lang, 'Order (profit centre)', 'ऑर्डर'), 'kg', tr(lang, 'Lots', 'लॉट')]}
src/app/(ops)/purchase/page.tsx:110:      {!prod && <p className="src-note">Value of each lot at its own PO rate (rule 45) is not traced yet: {sum?.valuation ?? 'valuation basis not loaded'}.</p>}
src/app/(ops)/quality/page.tsx:43:    ['Dispatch clearance (DCC)', 'डिस्पैच क्लियरेंस', 'Only lots with MC go on a DI; hold point 7.1 blocks dispatch and invoice', '/execution'],
src/app/(ops)/quality/page.tsx:86:        <Card title={tr(lang, 'RM lots · heat and TC route', 'RM लॉट · हीट और TC')} right={<RuleTag n={35} />}>
src/app/(ops)/quality/page.tsx:88:            head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Heat', 'हीट'), 'TC', tr(lang, 'Grade', 'ग्रेड'), tr(lang, 'Chem.', 'केमिकल'), tr(lang, 'Mech.', 'मैकेनिक�
src/app/(ops)/quality/page.tsx:89:            rows={(qc?.lots ?? []).slice(0, 25).map((l) => [<Lnk key="l" href={`/orders/${l.orderId}?tab=receipt`}>{l.poNumber} · {l.lot}</Lnk>, l.heatNo ?? <Chip key="h" s="red">not visible</Chip>, l.tcRo
src/app/(ops)/quality/page.tsx:90:            empty="No RM lots with a TC yet."
src/app/(ops)/quality/page.tsx:115:          <Mod href="/factory/lot-test-manual" icon="qc">{tr(lang, 'Lot test manual + lab basics', 'लॉट टेस्ट मैनुअल')}</Mod>
src/app/(ops)/quality/tc/page.tsx:24:  const reviewer = can(role, 'lot.decide');
src/app/(ops)/quality/tc/page.tsx:55:          <div className="mb-2 text-xs text-slate-600">Lots: {r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}${l.heatNo ? ` [${l.heatNo}]` : ''}`).join(' · ')}<
src/app/(ops)/quality/tc/page.tsx:80:                <Table head={['Heat', 'Grade', ...CHEM.map((c) => `${c} %`), 'YS', 'UTS', 'EL %', 'Lot', 'Internal flags', '']} min={1200}>
src/app/(ops)/receive/page.tsx:900:          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Flow: BOM (validated = 100, draft = 50) → Indent (issued ÷ indented kg) → Material inward (received ÷ indented kg) → pr
src/app/(ops)/receive/page.tsx:1141:                      <p className="small muted" style={{ margin: '4px 0 0', maxWidth: 360 }}>{tr(lang, 'Removes this receipt only, with its lots (stock + indent mapping), TC documents / heats, TC-pending
src/app/(ops)/review/page.tsx:80:          head={['Order', 'Lot', 'Progress', 'Due', 'Forecast', 'Status']}
src/app/actions/accounts.ts:88:  'unbilled.run': { cap: 'accounts.edit', run: async (_f, u) => { const r = await runUnbilledAutoLink(u); return `Unbilled dispatch check run – ${r.linked} lot(s) linked to a bill / return by the rules; ${r.
src/app/actions/galvLots.ts:33:  return write((user) => setLotZincPct(toId(outId, 'lot'), pct, user), { roles: rolesWith('galv.edit') });
src/app/actions/rm.ts:131:    const r = await updateLot(toId(lotId, 'lot'), obj(input), user);
src/app/actions/rm.ts:134:  }, { roles: rolesWith('lot.decide') });
src/app/actions/rm.ts:152:  return read(() => lotAllocationOptions(toId(lotId, 'lot')));
src/app/actions/rm.ts:158:  return write((user) => reallocateLot(toId(lotId, 'lot'), list, reason, user), { roles: ['Admin', 'Production'] });
src/app/actions/rm.ts:163:  return write((user) => resetLotAllocation(toId(lotId, 'lot'), reason, user), { roles: ['Admin', 'Production'] });
src/app/actions/rm.ts:171:  return write((user) => decideLot(toId(lotId, 'lot'), decision, remark, user), { roles: ADMIN_ROLES });
src/app/actions/stores.ts:235:    return `Lot ${d === 'ACCEPT' ? 'accepted' : 'rejected'} (Puja).`;
src/app/actions/stores.ts:266:    return `${r.heats} heat(s) read${r.cached ? " (from cache – file not sent again)" : ""}${r.lotsFilled ? `; heat no. filled on ${r.lotsFilled} inward lot(s)` : ""}.`;
src/app/actions/stores.ts:493:    return `Receipt ${r.receiptNo} deleted (PO ${p.poNumber}): ${x.lots} lot(s) / ${x.bars} bar(s) out of stock and indent mapping, ${x.tcDocs} TC doc(s) / ${x.heats} heat(s), ${x.nabl} TC-pending flag, ${x.che
src/app/actions/tmpl.ts:59:    return r.length ? `Heat no. filled from the TC: ${r.join('; ')}.` : 'No lot could be matched to a TC heat (fill it by hand or read the TC first).';
src/app/actions/vendors.ts:114:  return write((user) => setNoticeOutcome(toId(noticeId, 'notice'), obj(input), user), { roles: rolesWith('lot.decide') });
src/app/qa-form/[id]/page.tsx:65:    po: '', client: '', lot: '', date: '', reportNo: '', result: '', mark: '', by: '', remarks: '',
src/app/qa-form/[id]/page.tsx:114:            <td className={cell}><b>Lot</b></td>
src/app/qa-form/[id]/page.tsx:115:            <td className={cell}>{meta.lot}</td>
src/app/qc-print/page.tsx:66:  const lots = kind === 'itr' ? data.lots : data.lots.filter((l) => l.status === 'Clear');
src/app/qc-print/page.tsx:79:              {['Test', 'Lot no.', 'Section', 'Heat', 'Marks (pcs)', 'Values', 'Test date', 'Tested by', 'Source'].map((h) => (
src/app/qc-print/page.tsx:105:              {['RM lot', 'Heat no.', 'TC route', 'Grade', 'Chemical %', 'Mechanical', 'Weight (actual kg/m vs std)', ...(kind === 'itr' ? ['Status (internal)'] : [])].map((h) => (
src/app/qc-print/page.tsx:113:                <td className={cell}>{l.lot}</td>
src/app/qc-print/page.tsx:125:                <td className={cell} colSpan={7}>No RM lot with test data.</td>
src/app/qc-print/page.tsx:135:              {['Item / lot', 'Check', 'Samples required', 'Checked', 'Pass', ...(kind === 'itr' ? ['NCR', 'Flag'] : [])].map((h) => (
src/app/qc-print/page.tsx:182:  const lotLabel = lotType ? `${LOT_TYPE_LABEL[lotType as QaLotType]}${lotId ? ` #${lotId}` : ''}` : blank ? '' : 'All lots';
src/app/qc-print/page.tsx:194:          <td className={cell}><b>Lot</b> {lotLabel}</td>
src/app/qc-print/page.tsx:250:    const cols = ['NCR no.', 'Date', 'QAP clause / stage', 'Lot / mark', 'Non-conformance', 'Disposition', 'Concession by', 'Root cause / corrective action', 'Closed'];
src/app/qc-print/page.tsx:299:                  <th className={`${cell} text-left`}>Lot / mark / ref.</th>
src/app/vendor-ack/[token]/page.tsx:66:        <p className="mt-1 text-xs text-slate-500">Rejection is per size lot in totality (never individual bars / pieces).</p>
src/components/hub/OrderJourney.tsx:53:        {!f.expected && <span className="small muted">Forecast needs the order's lots and output history.</span>}
src/lib/accounts/orderMapping.ts:16:  GALV: 'Galvanising lots',
src/lib/approvalRequests.ts:8:  LOT_DECISION: 'RM lot reject / accept above scrap limit',
src/lib/approvalRequests.ts:55:      if (!posInt(p.lotId)) return 'The RM lot is missing.';
src/lib/approvalRequests.ts:131:      return `${txt(p.lotLabel) || `Lot #${p.lotId}`}: ${txt(p.decision).replace('_', ' ').toLowerCase()}`;
src/lib/assistant/mentions.ts:16:export const MENTION_KINDS = ['po', 'docket', 'mark', 'lot', 'vendor', 'card', 'indent'] as const;
src/lib/assistant/mentions.ts:32:  lot: 'lot',
src/lib/assistant/mentions.ts:33:  galv: 'lot',
src/lib/assistant/mentions.ts:42:export const MENTION_LABEL: Record<MentionKind, string> = { po: 'PO', docket: 'Docket', mark: 'Mark', lot: 'Galvanising lot', vendor: 'Vendor', card: 'Production card', indent: 'Indent' };
src/lib/assistant/mentions.ts:59:      kind = 'lot';
src/lib/assistant/questions.ts:193:    description: 'Open vendor notices (rejected / debit lots) and ERP indent lines past their required date with a balance.',
src/lib/auth/permissions.ts:93:  'lot.decide': EDITORS, // lot accept / reject / debit note (Production can only request)
src/lib/auth/permissions.ts:234:  'galv-lots': 'registers.view',
src/lib/cockpit/forecast.ts:153:    push('Galvanizing', addDays(cur, days), `${days} d turnaround${input.galvTurnaroundDays == null ? ' (default)' : ' (avg of past lots)'}`);
src/lib/cockpit/homeGroups.ts:10:  Decide: 'A choice is needed (scope, price, lot, rework, notice)',
src/lib/costing/calc.ts:139:  NB_SMALL_LOT_KG: { label: 'Nuts & bolts small-lot threshold (total bolt kg)', units: ['kg'], subject: 'DEFAULT', perSubject: false },
src/lib/costing/calc.ts:567:      ? `Nuts & bolts small lot: ${kg} kg < ${thresholdKg} kg – small-lot rate Rs ${smallLotRate}/kg used`
src/lib/costing/calc.ts:852:      const lotNote = small ? `Small-lot rate (bolts ${nbLot!.totalKg} kg < ${nbLot!.thresholdKg} kg)` : null;
src/lib/costing/poProgress.ts:379:    const inv = lot.invoiceRate && lot.invoiceRate > 0 ? { kind: 'INVOICE', subject: lot.receiptNo, value: lot.invoiceRate, unit: 'Rs/kg', effectiveFrom: lot.date } : null;
src/lib/costing/poProgress.ts:390:      ref: `Receipt ${lot.receiptNo} lot #${lot.lotId}`,
src/lib/costing/rmQuote.ts:181:  else if (qty < c.minQtyMt) fails.push(`Rate is for ${qty} MT, less than the ${c.minQtyMt} MT asked (small-lot rate).`);
src/lib/dedupe.ts:17:  `The same ${what} was just saved (#${id}, less than ${REPEAT_WINDOW_MIN} minutes ago) – not saved twice (double tap / re-submit). A genuine second lot can be entered after ${REPEAT_WINDOW_MIN} minutes.`;
src/lib/factory/sampling.ts:14:  /** Fixed number of pieces per lot (QAP "n pcs per lot"). */
src/lib/factory/sampling.ts:45:    return { sampleSize: s, basis: s >= n ? 'ALL' : 'QAP_QTY', codeLetter: null, note: `QAP quantum: ${qap.sampleQty} pcs per lot${s >= n ? ' (whole lot)' : ''}.` };
src/lib/factory/sampling.ts:52:  if (!row) return { sampleSize: n, basis: 'ALL', codeLetter: null, note: 'Lot below the IS 2500 table – every piece checked.' };
src/lib/factory/sampling.ts:53:  if (row.sampleSize >= n) return { sampleSize: n, basis: 'ALL', codeLetter: row.codeLetter, note: `IS 2500 code ${row.codeLetter}: sample ${row.sampleSize} ≥ lot – every piece checked.` };
src/lib/finance/tally.ts:124:      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'po number', 'cost centre', 'lot no']),
src/lib/inspection/core.ts:232:  items.push({ key: 'lines', label: 'Lot has marks and qty', ok: lines.length > 0, manual: false, detail: lines.length ? `${lines.length} mark(s), ${lines.reduce((s, l) => s + l.inspQty, 0)} pcs` : 'No mark wi
src/lib/inspection/core.ts:245:  items.push({ key: 'stage', label: 'Stage inspection done for the lot qty', ok: lines.length > 0 && stageShort.length === 0, manual: false, detail: stageShort.length ? `Stage-accepted below lot qty: ${list(st
src/lib/inspection/core.ts:258:      noHeat.length ? `Heat no missing on lots of ${list(noHeat)}.` : '',
src/lib/inspection/core.ts:260:    ].filter(Boolean).join(' ') || 'Heat no recorded for every section of the lot.',
src/lib/inspection/core.ts:264:  items.push({ key: 'galv', label: 'Galvanising record', ok: lines.length > 0 && galvShort.length === 0, manual: false, detail: galvShort.length ? `Galvanised (IN) below lot qty: ${list(galvShort)}.` : 'Galvan
src/lib/inspection/core.ts:291:  if (items.find((c) => c.key === 'lines' && !c.ok)) return 'The lot has no marks with inspection qty.';
src/lib/legacy/planningClean.ts:26:  [EXCLUDE_NO_PLANNING_NO]: 'No PLANING NO (cancelled / unplanned line, cannot be linked to a planning lot)',
src/lib/legacy/rules.ts:54:  { code: 'X5', title: 'Stock', oldValue: 'S11 Ceebuild Stock', newLogic: 'App store stock / RM lots', flagWhen: 'qty or kg differs', status: 'PENDING_SOURCE', needs: 'Pending source S11 (Power BI access)' },
src/lib/navigation.ts:219:      { key: 'galv-lots', label: 'Galvanising Lots & Zinc', icon: Layers, href: '/factory/galvanising', sub: "Entry" },
src/lib/navigation.ts:228:      { key: 'factory-manual', label: 'Lot Test Manual', icon: BookOpen, href: '/factory/lot-test-manual', sub: "Lab" },
src/lib/planning/cutting.ts:465:      throw new Error(`Store stock ${lot.sectionKey}: length and nos must be whole numbers > 0`);
src/lib/planning/cutting.ts:475:      warnings.push(`Store ${label} ${lot.nos} × ${lot.lengthMm} mm: ${per < 1 ? `too short for ${lot.forLengthMm} mm pieces` : `no ${lot.forLengthMm} mm piece left to cut`}, not used.`);
src/lib/planning/cutting.ts:594:    if (!Number.isInteger(l.lengthMm) || l.lengthMm <= 0 || !Number.isInteger(l.nos) || l.nos <= 0) throw new Error('Lot length and nos must be whole numbers > 0');
src/lib/planning/indentView.ts:207:      byLot.set(lot.id, { lineIds: [], flag: 'OK', message: 'Rejected lot: not counted against the order' });
src/lib/planning/indentView.ts:212:      byLot.set(lot.id, { lineIds: [], flag: 'NOT_ON_INDENT', message: `No indent line for ${lot.sectionKey} ${lot.orderedLengthMm} mm` });
src/lib/planning/lotMapping.ts:317:    const planned = lot.plannedCuts && lot.plannedCuts.length ? [...lot.plannedCuts].sort((a, b) => b - a) : choosePattern(lot.orderedLengthMm, pool, [], 'BEST_FIT', s).lens;
src/lib/planning/lotMapping.ts:329:      reason = `Measured ${lot.measuredLengthMm} mm >= ordered ${lot.orderedLengthMm} mm: cut as planned.`;
src/lib/planning/lotMapping.ts:358:          ? `Short ${shortBy} mm. Best re-nest gives extra scrap ${usable[0].sum.extraScrapPct}% > limit ${s.scrapLimitPct}%: whole lot rejected (Admin can override with a remark).`
src/lib/planning/lotMapping.ts:359:          : `Short ${shortBy} mm and no open demand of ${lot.sectionLabel} fits in ${lot.measuredLengthMm} mm: whole lot rejected.`;
src/lib/planning/supplierCopy.ts:70:    ['Supply conditions (every lot)'],
src/lib/purchase/annexurePdf.ts:161:    'Every lot with a valid mill test certificate. Rejection, if any, is per size lot in totality.',
src/lib/qa/flags.ts:118:      out.push({ lotType: 'GALV_LOT', lotId: l.id, lotLabel: l.label, code: 'GALV', label: 'PREECE / STRIPPING TEST TO BE ARRANGED', qapSl: '5.4–5.6', closesWith: 'GALVANIZING', marks: l.marks, detail: 'Coating thi
src/lib/qa/forms.ts:10:  RM_LOT: 'RM receipt lot',
src/lib/qa/forms.ts:11:  STOCK: 'Store stock lot',
src/lib/qa/forms.ts:12:  FAB_LOT: 'Fab lot (galv OUT challan)',
src/lib/qa/forms.ts:13:  GALV_LOT: 'Galv lot (galv IN challan)',
src/lib/qa/forms.ts:152:    title: 'Mill test certificate (lot traceability)',
src/lib/qa/limits.ts:20:  PER_LOT: 'n per lot',
src/lib/qa/qapParams.ts:72:  PCT: '% of the lot (setting SAMPLE_PCT)',
src/lib/qa/qapParams.ts:73:  EACH_LOT: 'n per lot',
src/lib/qa/qapParams.ts:80:  ONE_PER_SECTION_PER_LOT: '1 per section size per lot',
src/lib/qa/qapStage.ts:26:  if (stage === 'RECEIPT') return lot === 'RM_LOT' || (lot === 'ORDER' && has(line, 'RECEIPT'));
src/lib/qa/qapStage.ts:27:  if (stage === 'FABRICATION') return has(line, 'PRODUCTION') && (lot === 'FAB_LOT' || lot === 'ORDER');
src/lib/qa/qapStage.ts:74:      ? live.filter((e) => (e.lotType === lot.lotType && e.lotId === lot.id) || (e.lotType === 'ORDER' && !!e.markNo && marks.has(e.markNo.toUpperCase())))
src/lib/qap/annexureB.ts:72:        'Every inspection is recorded in the Ceebuild app against the supply it covers (order, PO item, BOM mark / part, RM lot, fabrication lot, galvanizing lot, consignment). Limits are checked on entry.',
src/lib/register/draftBomDb.ts:80:      const issues = [flags[i].issues, p.splitUnclear ? 'Qty split between POs unclear (Samrat to confirm): that lot is not in the total' : null].filter(Boolean).join('; ');
src/lib/registers/galvLots.ts:83:  if (out.direction !== 'OUT') p.push('The lot must be an OUT challan.');
src/lib/registers/galvLots.ts:85:  if (out.partyKey && inn.partyKey && out.partyKey !== inn.partyKey) p.push('The IN challan is from a different galvaniser than the lot.');
src/lib/registers/galvLots.ts:91:    p.push(`Black returned would be ${r3(out.linkedBlackKg + input.blackKg)} kg, above the ${r3(out.blackSentKg)} kg sent on the lot.`);
src/lib/registers/galvLots.ts:151:  return { pct: null, note: `Zinc % differs by item (${vals.join(' / ')} %) – enter it on the lot` };
src/lib/rm/lotAllocate.ts:84:        const d = open.get(`${orderId}|${lot.sectionKey}`);
src/lib/rm/lotAllocate.ts:98:        const d = open.get(`${lot.receiptOrderId}|${lot.sectionKey}`);
src/lib/rm/lotAllocate.ts:104:      const cands = sortDemand([...open.values()].filter((d) => d.sectionKey === lot.sectionKey && d.openKg > 1e-6 && (d.minPieceMm === null || d.minPieceMm <= lot.lengthMm)));
src/lib/rm/lotAllocate.ts:135:  if (total !== lotBars) return `The shares add up to ${total} bars; the lot has ${lotBars}.`;
src/lib/rules/puja0412.ts:12:  /** Rate the current order is charged (₹/kg): the lower of today's cost and the lot's old PO rate. */
src/lib/stores/entryDelete.ts:21:export const ENTRY_LABEL: Record<EntryKind, string> = { STORE_STOCK: 'Store stock entry', RM_LOT: 'RM inward lot', PROD_ENTRY: 'Production entry' };
src/lib/stores/galvDrill.ts:113:      errors.push(`${key}: not on this lot – only what was sent can be received.`);
src/lib/stores/receiptImport.ts:106:  if (hi < 0) throw new Error('Header row not found – the sheet needs at least the columns "Item" and "Qty" (also: Date, Type, Vendor, Invoice no, Rate, Size, Grade, Lot / heat, PO, Remarks).');
src/lib/stores/tc.ts:65:  if (lotsWithoutHeat > 0) return { allowed: false, reason: `${lotsWithoutHeat} lot(s) without a heat no.` };
src/lib/tmpl/qcPdf.ts:18:export const QC_LOTS_HEAD = ['RM lot/heat', 'TC route', 'Grade', 'Chemical', 'Mechanical', 'Status'];
src/lib/tmpl/qcPdf.ts:42:    page.drawText(safeText(`Generated ${d.generatedAt} IST from the app (checks, NCRs, RM lots). Internal QC document.`), { x: M, y: y - 30, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
src/lib/tmpl/qcPdf.ts:94:  table('RM lots', QC_LOTS_HEAD, d.lots, [16, 16, 8, 26, 22, 12]);
src/lib/ui/factoryScreens.ts:22:      'Total stock tile = all steel in kg / MT (and Rs lakh at the lot purchase rate for money roles).',
src/lib/ui/factoryScreens.ts:62:      'Tiles: checks due / done, NCRs open, TO BE ARRANGED flags, lots awaiting 4.1 release, ready for inspection offer.',
src/lib/ui/factoryScreens.ts:63:      'Pick an order to see its compliance view (flags lot-wise, hold points 4.1 / 7.1, fab-lot release, records) and its RM lots with TC route and grade.',
src/lib/ui/factoryScreens.ts:98:      'Out: a lot (OUT challan) is made from items cleared at hold point 4.1 – orders, items, pcs, black weight (weighbridge slip), zinc issued (zinc norm by thickness), vehicle; the challan prints material
src/lib/ui/factoryScreens.ts:99:      'In: select the lot, then section type → size → length or search by mark; enter pcs received (sent vs received shown) and the galvanised weight.',
src/lib/ui/factoryScreens.ts:146:      'Record the sale against the lot.',
src/lib/ui/factoryScreens.ts:158:      'Lot-wise test manual (EN / HI / BN, read aloud) is linked from this page.',
src/lib/ui/hubNav.ts:62:    T('Puja decides (lots)', '/factory/rm-inward?tab=reviews'),
src/lib/ui/hubNav.ts:196:      L('Stage entry', '/receive?home=production', ['Production entry', 'Cutting', 'Holing / punching', 'Punching', 'Drilling', 'Bending', 'Welding / assembly', 'Annealing', 'Marking / numbering', 'Marking', 'Number
src/lib/ui/hubNav.ts:271:      L('Lot sampling / stage inspection', '/factory/qc', ['QC (order-wise)', 'Stage inspection', 'First piece', 'Sample check', 'Lot sampling']),
src/lib/ui/hubNav.ts:275:      L('Lot test manual', '/factory/lot-test-manual', ['Lot Test Manual']),
src/lib/ui/menuAccess.ts:28:  quality: ['/quality', '/factory/lab', '/factory/lot-test-manual', '/production/qa-checks', '/production/ncr', '/production/instruments', '/inspection'],
src/lib/ui/rules.ts:14:  [3, 'Only client-scope items costed; N&B own line and margin', 'Done', 'src/lib/costing/calc.ts (NB_RATE lot rule)'],
src/lib/ui/rules.ts:33:  [22, 'QC, ITR, client ITC, F-13, instruments, test manual', 'Partly', '/quality · /quality/lab (F-09) · /factory/lot-test-manual · /qc-print (F-13). Pending – client ITC format per client'],
src/lib/ui/rules.ts:38:  [27, 'Quote complete sets; assume and include bolts', 'Partly', 'N&B lot costing (NB_SMALL_LOT_KG). Pending – bolts not added automatically when the enquiry omits them'],
src/lib/ui/rules.ts:76:  [65, 'Every production stage entry includes its quality check; the checks are consolidated per lot into an internal TC', 'Partly', 'Stage sample checks; internal TC from lab results (DRAFT when untested). Pending �
src/lib/ui/rules.ts:84:  [73, 'For every approved indent the app picks the suppliers to send the enquiry to from previous purchases of each section', 'Partly', 'Supplier routing (Aanchal / Avirup / small lot). Pending – supplier pick from
src/lib/ui/rules.ts:97:  [86, 'Chemical and mechanical test record per heat checked against IS 2062 and linked to every production entry; no result = lot held from inspection and client ITC', 'Partly', 'Lab tests per heat / lot (/factory/la
src/lib/ui/rules.ts:105:  [93, 'Short supply from a wrong indent: trace invoice → order → indent → BOM rev, compare with the approved drawing, create an Additional supply lot on the original order (same PO / MC / invoice ref), apply t
src/lib/ui/rules.ts:112:  [99, 'Every stage after cutting: lot entry with pcs, sample check, never more than the previous stage made; first-off gate (R15) checked', 'Done', '/production/stages · src/lib/planning/prodStages.ts'],
src/lib/ui/rules.ts:113:  [100, 'Sample Not OK: NCR + lot held + rework entry; lot released only after a re-check', 'Partly', 'Auto NCR (src/lib/qa/limits.ts), /production/ncr, /factory/rework. Pending – release only after a re-check'],
src/lib/ui/rules.ts:117:  [104, 'Stage sample checks rolled per lot into the internal TC (R65) and the inspection report (R67)', 'Partly', 'Internal TC feed from lab results. Pending – stage checks rolled into the TC and the report'],
src/lib/ui/rules.ts:120:  [107, 'Galvanising weights by photo OCR at galv out / in (weight out, weight in, zinc pick-up per lot) and a flag for lots out too long (R68)', 'Partly', 'Galvanising copies with OCR; lots / zinc (galvLots.ts). Pen
src/lib/ui/rules.ts:121:  [108, 'Annealing (in-house) is a production stage: own stage tab and left-panel link, same lot entry (pcs, sample check, OK / Not OK), never more than the previous stage; in the order stage flow and the machine-wis
src/lib/ui/rules.ts:145:  [131, 'Unbilled dispatch: every OUT matched to a Tally invoice or return; unmatched lots amber / red with a Fix button. Tally delivery notes → orders (ref, app dispatch – kg difference shown, invoice, same part
src/lib/ui/rules.ts:159:  [145, 'Galvanising lots: OUT challan = lot, IN linked with black / galv kg, actual zinc %, zinc due per galvaniser', 'Done', '/execution/galvanising · src/lib/registers/galvLots.ts'],
src/lib/ui/rules.ts:165:  [151, 'Packing / weight list per inspection lot, DI or dispatch, mark-wise', 'Done', '/execution/packing · src/lib/packing.ts'],
src/lib/ui/rules.ts:169:  [155, 'One key per section everywhere (FT 75X40 = ISMC 75x40, FL 50X8 = Flat 50x8, L75X75X6 = ISA75X75X6); FT / FL decided by the section master; old stored keys re-keyed; sections that cannot be mapped are listed;
src/lib/ui/rules.ts:175:  [161, "Entry-level delete with Admin approval: the maker (or head / Admin) requests the delete with a reason; nothing is deleted and the pcs / kg are on hold until Admin approves (soft delete, stock reversed, logge
src/lib/ui/templateF.ts:163:  /** Unit word after the count ("rows", "cards", "lots" …). */
src/lib/ui/tileInventory.ts:219:    ['Indents / Drafts / Issued MT / All open MT / Lots / Bars / Usable wt / Bars rejected', null, 'filter', 'totals of the table below'],
src/lib/ui/tileInventory.ts:220:    ['Short lots', null, 'filter'],
src/lib/ui/tileInventory.ts:251:    ['Receipt tab: receipts / bars / short lots / pieces', null, 'none', 'totals of the receipt lots right below (no link / heading yet)'],
src/lib/ui/tileInventory.ts:257:    ['Receipts / With discrepancy / Lots rejected / Debit value', '/drill/vendor-*?vendor=<id>', 'list', 'Back returns to the vendor'],
src/lib/ui/tileInventory.ts:269:    ['Out (MT)', null, 'none', 'kg of the lots that went out (backward profit); the ledger has no per-lot rows yet'],
src/lib/vendor/checks.ts:42:  REJECTED: 'Rejected – whole size lot',
src/lib/vendor/checks.ts:188:      out.push({ ...base(lot, line), code: 'SECTION', receivedKg: kg, discrepancy: `received ${lot.sectionLabel}${line ? `, PO line is ${line.sectionLabel}` : ' – section not on the PO'}`, decision: 'REJECTED'
src/lib/vendor/checks.ts:193:      if (lines.length) out.push({ ...base(lot, null), code: 'LENGTH_UNORDERED', receivedKg: kg, discrepancy: `${lot.measuredLengthMm} mm x ${lot.nos} nos – length ${lot.orderedLengthMm} mm not ordered on this
src/lib/vendor/checks.ts:210:        discrepancy: `${sign(diff)} mm on ${lot.nos} nos (received ${lot.measuredLengthMm} mm, ordered ${line.lengthMm} mm)`,
src/lib/vendor/checks.ts:213:        debitWorking: replanned ? 'short lot re-planned within the scrap limit: debit note for the short length' : null,
src/lib/vendor/checks.ts:226:        discrepancy: `${sign(diff)} mm on ${lot.nos} nos (agreed tolerance +${cfg.tolPlusMm} mm${allowedOver > cfg.tolPlusMm ? ` over the ${cfg.stepMm} mm step` : ''}), excess ${r3((diff / 1000) * lot.nos * (kgm
src/lib/vendor/messages.ts:74:    'Rejection is per size lot in totality (never individual bars / pieces). Rejected lots are to be lifted and replaced at your cost.',
src/lib/vendor/supplyConditions.ts:8:  'Raw material test certificate (TC): a valid mill TC must come with every lot of material, without exception.',
src/lib/workflow/stages.ts:133:    what: 'Bars received are entered as lots (section, length, nos). The app maps them to the pieces needed and reserves them against the BOM. Mill TCs are attached.',
src/lib/workflow/stages.ts:136:      'Rejection is per size lot in total, never single bars.',
src/lib/workflow/stages.ts:137:      'Scrap limit for accepting a re-planned short lot is 2 %.',
src/lib/workflow/stages.ts:170:    what: 'Marks for galvanised finish go out on an OUT challan (a lot) and come back on IN challans. The app tracks black kg sent, returned and zinc picked up.',
src/lib/workflow/stages.ts:173:      'Hold point 4.1: the lot must be released before it goes out.',
src/lib/workflow/stages.ts:202:    what: 'A mark-wise packing / weight list is made per lot, DI or dispatch. Vehicles are arranged and the dispatch is recorded against the order.',
src/modules/accounts/server/billMatch.ts:200:      const closed = outLots.length > 0 && [...lots.values()].every((l) => l.figures.status !== 'AT_GALVANISER') && !!lastIn && daysBetween(lastIn, t) > recon.jwWaitDays;
src/modules/accounts/server/billMatch.ts:212:      if (!pcts.length && lots.size) m.notes.push('Contract zinc % not set on the lot / Costing Master – pick-up not checked');
src/modules/accounts/server/billMatch.ts:216:      rows.push({ ...base, ...extra, contractCheck: check, aboveContract: m.deductions.some((d) => d.code === 'RATE' && d.label === GI_ABOVE_LABEL), partyId: pid, sentSource: outLots.length ? 'Ap
src/modules/accounts/ui/PayablesDetail.tsx:178:              <Td>{m.kind === 'GALV' ? 'Galvanising lot' : 'Job work'}</Td>
src/modules/approvalRequests/server.ts:95:      return `Lot decision set to ${String(p.decision)}.`;
src/modules/approvalRequests/server.ts:165:      const kind = pick ? pick[1].toLowerCase() : Number(p.lotLineId) > 0 ? 'lot' : Number(p.bomLineId) > 0 ? 'bom' : Number(p.cardLineId) > 0 ? 'card' : null;
src/modules/approvalRequests/server.ts:166:      const id = pick ? Number(pick[2]) : Number(kind === 'lot' ? p.lotLineId : kind === 'bom' ? p.bomLineId : p.cardLineId);
src/modules/approvalRequests/server.ts:167:      if (!kind || !(id > 0)) throw new UserError('No proposal: write the pick in the remark – bom:<id>, lot:<id> or card:<id> (from the options listed).');
src/modules/approvalRequests/server.ts:169:      if (kind === 'lot') {
src/modules/assistant/server/records.ts:61:    case 'lot': {
src/modules/assistant/server/records.ts:69:      const rows = chs.map((c) => [lots.get(c.id) ?? '–', c.challanNo, d(c.challanDate), c.jobWorker, c.order.poNumber, n(c.blackWtKg, 1), c.lines.reduce((s, l) => s + l.pieces, 0)]);
src/modules/assistant/server/records.ts:70:      return card(m, ['Lot', 'OUT challan', 'Date', 'Galvaniser', 'PO', 'Black kg', 'Pcs'], rows, chs.length === 1 ? `/factory/galvanising/challans?id=${chs[0].id}` : '/factory/galvanising');
src/modules/assistant/server/records.ts:101:    const kinds: MentionKind[] = ['po', 'docket', 'mark', 'lot', 'vendor', 'card', 'indent'];
src/modules/assistant/server/records.ts:115:    case 'lot':
src/modules/assistant/ui/AssistantPanel.tsx:468:                      placeholder={ai ? 'Ask anything about the app data or documents… (@PO, @docket, @mark, @lot, @vendor)' : 'Type or speak a few words… (@PO 4500… shows the record)'}
src/modules/cockpit/server/completionHistory.ts:263:  if (!/^(o|di)\d+$/.test(lotKey)) throw new UserError('Unknown delivery lot.');
src/modules/cockpit/server/deliveries.ts:114:    if (r.due || !orderDis.length) lots.push({ key: `o${r.id}`, lot: 'Full PO', due: r.due ? ymd(r.due) : null, kg: balance });
src/modules/cockpit/server/deliveries.ts:115:    for (const x of orderDis) lots.push({ key: `di${x.id}`, lot: `DI ${x.di_no}`, due: addDays(ymd(x.di_date), diAlertDays), kg: Math.max(0, (x.wt_kg ?? 0) - (x.sent_kg ?? 0)) });
src/modules/cockpit/server/deliveries.ts:123:      const cap = (n: number) => (lot.lot === 'Full PO' ? n : Math.min(n, lot.kg));
src/modules/cockpit/server/deliveries.ts:139:        key: `${lot.key}`,
src/modules/cockpit/server/digest.ts:53:  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(r.lot)}</td>
src/modules/cockpit/server/digest.ts:85:${red.length ? `<table style="border-collapse:collapse;width:100%">${['Order', 'Lot', 'Due', 'Forecast', 'Slip (days)', 'Delaying stage'].map(th).join('')}${riskRows}</table>` : '<p>None.</p>'}
src/modules/cockpit/server/extras.ts:194:      detail: q.lots.slice(0, 4).map((l) => `${l.lot}: ${l.items.join(', ')}`).join('; ') + (q.lots.length > 4 ? ` (+${q.lots.length - 4} lots)` : ''),
src/modules/cockpit/server/homeTiles.ts:103:    { key: 'stock', label: 'Stock last counted', at: stockLastCount, staleDays, href: '/receive?home=stock', note: 'physical count of store / lots / cut pieces' },
src/modules/cockpit/server/panels.ts:43:  RM_SHORT_OPEN: { action: 'Decide short RM lot', button: 'Decide' },
src/modules/cockpit/server/panels.ts:370:      detail: `${r.lot}: forecast ${r.forecast} vs due ${r.due} (${r.slipDays} d late, ${r.stage ?? '–'})`,
src/modules/cockpit/ui/CockpitPage.tsx:314:      search={(r) => `${r.order} ${r.client} ${r.lot} ${r.stage}`}
src/modules/cockpit/ui/CockpitPage.tsx:319:          <th className={th}>Lot</th>
src/modules/cockpit/ui/CockpitPage.tsx:337:            <td className={td}>{r.lot}</td>
src/modules/cockpit/ui/CockpitPage.tsx:364:      subtitle="Committed = latest revised date told to the client, else the delivery due date. Projected = inspection readiness (RM date + factory lead, else end of production / galvanising in the
src/modules/cockpit/ui/CockpitPage.tsx:366:      search={(r) => `${r.order} ${r.client ?? ''} ${r.lot}`}
src/modules/cockpit/ui/CockpitPage.tsx:371:          <th className={th}>Lot</th>
src/modules/cockpit/ui/CockpitPage.tsx:388:            {r.lateLots > 1 && <div className="text-[11px] text-slate-500">{r.lateLots} lots late</div>}
src/modules/cockpit/ui/CompletionDateHistory.tsx:73:            <b className="text-slate-800">{l.lot}</b>
src/modules/cockpit/ui/CompletionDateHistory.tsx:122:                <th className="pr-3 font-medium">Lot</th>
src/modules/cockpit/ui/CompletionDateHistory.tsx:195:  const [d, setD] = useState({ revisedDate: lot.forecast > today ? lot.forecast : '', informedOn: today, refMail: '', toldTo: '', remarks: '' });
src/modules/cockpit/ui/CompletionDateHistory.tsx:206:    <Modal title={`Revised date told to client – ${lot.lot}`} onClose={onClose}>
src/modules/cockpit/ui/CompletionSettingsForm.tsx:51:        {field('factoryLeadMinDays', 'Factory lead – min days', 'Days after RM receipt (Aanchal date) the lot can be ready; the call is due this − lead days.')}
src/modules/controls/server/leakage.ts:141:      const f = await raiseIfOut({ checkCode: 'ZINC_VS_NORM', actual, expected: r.norm, refTable: 'galv_challans', refId: r.id, refLabel: `Lot ${r.challan_no}`, orderId: r.order_id, partyName: r.pa
src/modules/controls/server/leakage.ts:154:      const f = await raiseIfOut({ checkCode: 'GALV_OUT_IN', actual: r.returned, expected: r.sent, refTable: 'galv_challans', refId: r.id, refLabel: `Lot ${r.challan_no}`, orderId: r.order_id, part
src/modules/costing/ui/ItemCostingPage.tsx:764:            <div className={`mt-2 rounded border px-3 py-1.5 text-xs ${res.nutsBolts.lot.applied === 'SMALL_LOT' ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 
src/modules/costing/ui/ItemCostingPage.tsx:765:              <span className="font-semibold">{res.nutsBolts.lot.applied === 'SMALL_LOT' ? 'Small-lot N&B rate applied' : 'Standard N&B rate applied'}</span> – {res.nutsBolts.lot.text}
src/modules/drill/server/opsSources.ts:45:        { key: 'item', label: 'Item / lot' },
src/modules/drill/server/opsSources.ts:54:      basis: 'QA sampling per check line and lot (QAP orders), same rows as the QC summary table.',
src/modules/drill/server/opsSources.ts:84:        { key: 'lot', label: 'Lot' },
src/modules/drill/server/opsSources.ts:88:      rows: qc.detail.flags.map((f) => ({ href: `/orders/${f.orderId}?tab=qa`, cells: { po: f.poNumber, lot: f.lot, what: f.label, detail: f.detail }, value: 1, tone: 'amber' })),
src/modules/drill/server/opsSources.ts:471:      tile: 'Lots rejected',
src/modules/drill/server/opsSources.ts:473:      noun: ['lot', 'lots'],
src/modules/drill/server/opsSources.ts:484:      whyZero: 'no lot of this vendor was rejected.',
src/modules/drill/server/opsSources.ts:485:      basis: 'RM receipt lots of this vendor with the decision Rejected (rejection is per size lot).',
src/modules/factory/ui/DimensionChecksPage.tsx:149:            <label><span className={labelCls}>QAP qty per lot (override)</span><input inputMode="numeric" className={fieldCls} value={head.qapSampleQty} onChange={(e) => setHead({ ...head, 
src/modules/factory/ui/LabInstrumentsPage.tsx:158:        <a href="/factory/lot-test-manual" className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
src/modules/factory/ui/LotTestManualPage.tsx:53:          <h1 className="text-lg font-bold text-slate-900">Lot test manual</h1>
src/modules/factory/ui/LotTestManualPage.tsx:54:          <p className="text-xs text-slate-500">How to test a lot, step by step. Choose the language and press Read aloud. (Bengali / Hindi voices depend on the phone / PC; if none is installe
src/modules/factory/ui/StagePicker.tsx:31:          'Enter lot by lot: each card line (or cut-stock lot) with the pieces done and the sample check. The first piece of a mark on each setup must pass the stage inspection before the rest is en
src/modules/finance/server/backwardProfit.ts:339:      const carried = t !== it.month ? `${it.month} had no lot out – carried to ${t}; ` : '';
src/modules/finance/server/backwardProfit.ts:340:      ledger.push({ ...it.e, amount: r2(it.e.voucherAmount * sh.share), share: sh.share, how: 'LOT', basis: `${carried}lots out ${t}: ${Math.round(sh.kg).toLocaleString('en-IN')} of ${Math.ro
src/modules/finance/server/backwardProfit.ts:346:    if (sOut > 0 && !sSale) gaps.push(`Lots went out (${(sOut / 1000).toFixed(1)} MT) but no Tally sale is mapped to this order – map it on Accounts → Order Cost Mapping.`);
src/modules/finance/server/flowGaps.ts:110:      return rs.map((r) => ({ key: `R${r.id}`, date: ymd(r.receiptDate), party: r.supplier, docs: [r.invoiceNo], kg: r.lots.some((l) => l.wtKg !== null) ? Math.round(r.lots.reduce((s, l) => s + (n(
src/modules/finance/server/takeover.ts:100:    const r = await runReadyStockChecks(user, `Ready-stock list uploaded (${lots.length} lines)`);
src/modules/finance/server/takeover.ts:101:    return `Ready-stock list loaded: ${lots.length} lines, ${kg.toLocaleString('en-IN')} kg${parsed.skipped.length ? ` (${parsed.skipped.length} rows skipped: ${parsed.skipped.slice(0, 3).join('; '
src/modules/finance/ui/TakeoverCard.tsx:30:          {t.provisional && <div className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900"><b>Provisional</b> – {t.takeoverDate ? 'ready-stock list pending' : `takeover date not known: star
src/modules/finance/ui/TakeoverCard.tsx:48:              <span className="text-xs text-slate-600">{t.list.lots ? `${t.list.lots} lines · ${Math.round(t.list.kg).toLocaleString('en-IN')} kg · ${t.list.fileName ?? ''} (${t.list.by ?? ''})` 
src/modules/fix/server/draftReceiptProvider.ts:71:      { label: 'Lots / kg', value: `${row.lots} lot(s) · ${row.kg.toLocaleString('en-IN')} kg` },
src/modules/fix/server/jwOrderProvider.ts:73:      : { label: 'No order – repairs, trials, own use', ruleOk: true, ruleNote: null, placeholder: 'What was it (repair job, trial lot, own use …)' },
src/modules/fix/server/unbilledProvider.ts:73:    notApplicable: { label: 'Sample / replacement / inter-company', ruleOk: false, ruleNote: 'Exception – Admin confirms', placeholder: 'Sample, Replacement or Inter-company – and why (e.g. 
src/modules/inspection/server/calls.ts:286:    `The inspection call cannot be raised: still to be arranged – ${list.slice(0, 6).join('; ')}${list.length > 6 ? ` (+${list.length - 6} more lots)` : ''}. Upload the records on the order's "QA
src/modules/inspection/server/reply.ts:27:  if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Give callNo, or orderId + lot.');
src/modules/inspection/server/reply.ts:33:    throw new UserError(`Order ${orderId} has ${calls.length} calls: give the lot.`);
src/modules/inspection/server/reply.ts:40:    (/^\d+$/.test(lot) && Number(lot) >= 1 && Number(lot) <= calls.length ? calls[Number(lot) - 1] : undefined);
src/modules/inspection/server/reply.ts:41:  if (!hit) throw new UserError(`Lot ${lot} not found on order ${orderId}.`);
src/modules/inspection/ui/InspectionCallsPanel.tsx:123:          note="A call cannot be approved or sent for marks from a lot listed here (order-level items stop every call). Close them on the order's QA records & compliance tab."
src/modules/inspection/ui/InspectionCallsPanel.tsx:376:                title={red.length ? 'Enabled when the lot is ready and the pre-call checklist is green' : 'Numbers the call and mails letter + Annexure-A (cc Soumitra, Puja and you)'}
src/modules/inspection/ui/InspectionCallsPanel.tsx:657:          <legend className="px-1 text-xs font-semibold text-slate-700">Lot qty (0 removes the mark)</legend>
src/modules/maintenance/server/jobAilRemap.ts:80:    await log('rm_receipts', made.id, 'created', null, `same no. as receipt #${src.id}, carries lots moved from it`);
src/modules/maintenance/server/jobAilRemap.ts:94:    if (l5000.length !== 1) note('2 lot 5000 mm × 84', l5000.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', `${RECEIPT_A} angle lots: ${angleLots.map((l) => `${l.measuredLengthMm}×
src/modules/maintenance/server/jobAilRemap.ts:101:      changes.push({ Lot: lot.id, Receipt: RECEIPT_A, From: `${srcA.order.poNumber} · ordered ${lot.orderedLengthMm} mm · ${lot.lengthStatus}`, To: `${BADARPUR} · ordered 4700 mm · ${sup
src/modules/maintenance/server/jobAilRemap.ts:105:        await log('rm_receipt_lots', lot.id, 'moved to the R-PO-138 4700 mm line', `receipt #${lot.receiptId}, line ${lot.indentLineId ?? '-'}, ordered ${lot.orderedLengthMm} mm, ${lot.lengt
src/modules/maintenance/server/jobAilRemap.ts:108:      note('2 lot 5000 mm × 84 → 4700 mm line', apply ? (line4700 ? 'MOVED' : 'NOT MOVED – target line missing') : 'WILL MOVE', remark);
src/modules/maintenance/server/jobAilRemap.ts:112:    if (l4270.length !== 1) note('4 lot 4270 mm × 1', l4270.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', RECEIPT_A);
src/modules/maintenance/server/jobAilRemap.ts:116:      changes.push({ Lot: lot.id, Receipt: RECEIPT_A, From: `${srcA.order.poNumber} · ${lot.decision}`, To: `${LCC} · ACCEPTED · for mark 4P-6`, Decision: 'ACCEPTED', Note: remark });
src/modules/maintenance/server/jobAilRemap.ts:120:        await log('rm_receipt_lots', lot.id, 'accepted, allocated to LCC 4P-6', `receipt #${lot.receiptId}, ${lot.decision}`, `receipt #${rid}, ACCEPTED, ordered = actual 4270 mm`);
src/modules/maintenance/server/jobAilRemap.ts:123:      note('4 lot 4270 mm × 1 → LCC 42008150 4P-6', apply ? 'DONE' : 'WILL DO', remark);
src/modules/maintenance/server/jobAilRemap.ts:134:    const remark = `Accepted at the supplied length 5550 mm (ordered ${lot.orderedLengthMm} mm)`;
src/modules/maintenance/server/jobAilRemap.ts:135:    changes.push({ Lot: lot.id, Receipt: RECEIPT_B, From: `${lot.decision} · ${lot.lengthStatus}`, To: 'ACCEPTED · OK', Decision: 'ACCEPTED', Note: remark });
src/modules/maintenance/server/jobAilRemap.ts:138:      await log('rm_receipt_lots', lot.id, 'accepted at supplied length', `${lot.decision} / ${lot.lengthStatus}`, 'ACCEPTED / OK (5550 mm)');
src/modules/maintenance/server/jobAilRemap.ts:172:  note('3 + 6 lots re-judged (length step, standard kg)', apply ? `${wtRows.length} lots updated` : `${wtRows.length} lots to update`, `${mine.length} receipts · ${bars} bars · ${Math.roun
src/modules/maintenance/server/jobAilRemap.ts:183:    'Lots moved / decided': changes,
src/modules/maintenance/server/jobBomBackfill.ts:245:              columnMap: { source: 'REGISTER_2811', note: 'One piece per mark; planning lots added up', job: 'BOM_BACKFILL_0612' },
src/modules/maintenance/server/jobLotAlloc.ts:46:        'Lot bars': l?.nos ?? '',
src/modules/maintenance/server/jobLotAlloc.ts:67:      { Item: 'Lots without an allocation (not rejected)', Value: ids.length },
src/modules/maintenance/server/jobLotAlloc.ts:68:      { Item: apply ? 'Lots written' : 'Lots to write', Value: run.changed },
src/modules/maintenance/server/jobLotAlloc.ts:69:      { Item: 'Lots with a manual allocation (left as they are)', Value: run.manualKept },
src/modules/maintenance/server/jobLotAlloc.ts:71:      { Item: 'Reservation', Value: 'Not re-run by this job – it follows on the next receipt / lot decision / re-plan / BOM confirm of each order' },
src/modules/maintenance/server/jobRmFix.ts:172:    [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 60).map(([d, c]) => ({ Date: d, Lots: c.lots, 'MT as stored': mt(c.before), 'MT after weight fix': mt(c.after) }));
src/modules/maintenance/server/jobRmFix.ts:177:      { Item: ctx.apply ? 'Receipt lots set to the standard weight' : 'Receipt lots with a wrong typed weight', Value: ctx.apply ? lotsFixed : wrong.length },
src/modules/maintenance/server/jobRmFix.ts:179:      { Item: 'Receipt lots without a kg/m in the section master (weight not checked – see sheet)', Value: noKgm.length },
src/modules/maintenance/server/jobRmFix.ts:187:    'Lots without kg-m': noKgm,
src/modules/maintenance/server/jobSectionRekey.ts:192:      { Item: ctx.apply ? 'Step 2 – receipt lots set to the standard kg' : 'Step 2 – receipt lots with a wrong typed kg', Value: ctx.apply ? w.lotsFixed : w.wrong.length },
src/modules/maintenance/server/jobSectionRekey.ts:194:      { Item: 'Step 2 – lots still without a kg/m (see sheet)', Value: w.noKgm.length },
src/modules/maintenance/server/jobSectionRekey.ts:204:    'Lot weights': w.wrong.map((x) => x.row),
src/modules/maintenance/server/jobSectionRekey.ts:205:    'Lots without kg-m': w.noKgm,
src/modules/maintenance/server/maintenance.ts:43:  SECTION_REKEY_0612: { label: 'Section names the same everywhere: every stored section key re-keyed with the current key function (FT / FL decided by the section master), section master dupl
src/modules/maintenance/server/maintenance.ts:44:  LOT_ALLOC_0612: { label: 'RM lots -> orders: every received lot (not rejected, no allocation yet) split over the indent line\'s order, then other live orders by priority (High > Normal > Lo
src/modules/maintenance/server/maintenance.ts:322:        done.push(`${la.rowCount} lot allocation rows deleted`);
src/modules/maintenance/server/maintenance.ts:373:          done.push(`${w.rowCount} receipt lot weights restored (vendor checks: press Re-check on the receipt)`);
src/modules/maintenance/server/maintenance.ts:410:          done.push(`${w.rowCount} receipt lot weights restored (vendor checks: press Re-check on the receipt)`);
src/modules/maintenance/server/maintenance.ts:426:          done.push(`${lots.rowCount} new planning lots deleted`);
src/modules/overview/server/flags.ts:127:  SELECT rr.order_id, 'RM_SHORT_OPEN', 'medium', 'Short RM lot not settled',
src/modules/overview/server/flags.ts:128:         count(*) || ' short lot(s) on GRN ' || string_agg(DISTINCT rr.receipt_no, ', ') || ' pending mapping or need the debit note no.',
src/modules/packing/server.ts:77:  if (!['CALL', 'DI', 'DISPATCH'].includes(source)) throw new UserError('Choose the source: inspection lot, DI or dispatch.');
src/modules/packing/server.ts:104:  if (dup) throw new UserError(`Packing list ${dup.listNo} already exists for this ${source === 'CALL' ? 'inspection lot' : source === 'DI' ? 'DI' : 'dispatch'}.`);
src/modules/packing/server.ts:105:  if (!src.length) throw new UserError(source === 'CALL' ? 'The call has no marks.' : 'No inspected (accepted) pieces left to pack on this order: make the list from the inspection lot, or record the inspect
src/modules/packing/server.ts:170:    if (r.sourceType === 'CALL') return `Inspection lot ${calls.find((c) => c.id === r.callId)?.callNo ?? `call #${r.callId}`}`;
src/modules/packing/ui/PackingListsPage.tsx:103:                {sources.calls.length > 0 && <optgroup label="Inspection lot (call)">{sources.calls.map((c) => <option key={c.id} value={`CALL:${c.id}`}>{c.label}</option>)}</optgroup>}
src/modules/poIntake/server/poProgress.ts:215:      if (t.length) tally.set(`Receipt ${l.receipt.receiptNo} lot #${l.id}`, [...new Set(t)].join(', '));
src/modules/production/server/addlSupply.ts:14:const NOT_SET_UP = 'Additional-supply lots are not set up on the server yet (migration 20261205200000_mapping_fix_additional_supply).';
src/modules/production/server/addlSupply.ts:55:  if (!i.lines.length) throw new UserError('An additional-supply lot needs at least one mark short.');
src/modules/production/server/addlSupply.ts:79:    if (ind) await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'root_cause', oldValue: null, newValue: `R93 ${i.cause}: ${i.indentMissing ?? i.causeNote ??
src/modules/production/server/addlSupply.ts:120:    if (!ln.length) throw new UserError('Lot line not found.');
src/modules/production/server/addlSupply.ts:122:    if (e.orderId && e.orderId !== L.order_id) throw new UserError('The lot is on another order than the entry.');
src/modules/production/server/jobs.ts:268:        await saveJob({ type: 'RECEIPT', id: l.id, ref: `GRN ${l.receipt.receiptNo} lot ${l.measuredLengthMm} mm x ${l.nos}`, location: null }, m);
src/modules/production/server/jobs.ts:462:          c.refs.add(`${j.jobNo} (${j.sourceType === 'STOCK' ? 'stock' : 'lot'} ${j.barLengthMm} mm)`);
src/modules/production/server/jobs.ts:891:    .map((x) => `NABL TEST TO BE ARRANGED – ${x.job.sourceRef ?? `${x.job.sourceType.toLowerCase()} lot ${x.job.sourceId}`} (${x.job.order.poNumber})`);
src/modules/production/server/receiptPlan.ts:135:  const lotRows = receipts.flatMap((r) => r.lots.filter((l) => l.decision !== 'DELETED').map((l) => ({ r, l, cls: lotClass(l.decision, l.lengthStatus) as LotClass })));
src/modules/production/server/receiptPlan.ts:391:  if (waiting.length) warnings.push(`${waiting.length} lot(s) wait for a decision (Use / Debit note / Reject in Flags to Puja) – not planned until decided.`);
src/modules/production/ui/DailyPlanPage.tsx:99:  const planKeys = useMemo(() => new Set(lots.filter((r) => r.tab === 'PLAN').map((r) => r.sectionKey)), [lots]);
src/modules/production/ui/PlanBoard.tsx:137:      { key: 'why', label: 'Why', cell: (r) => (r.reason === 'ALL_ON_PLANS' ? 'All bars already on open plans' : 'No bar in store / accepted lots') },
src/modules/production/ui/ReceiptPlan.tsx:125:        {pv && <span className="text-xs text-slate-600">{pv.receipts} receipt(s) · {pv.lots.length} lot(s) · cards dated {dmy(pv.planDate)}</span>}
src/modules/production/ui/ReceiptPlan.tsx:131:          <summary className="cursor-pointer text-xs font-semibold">Lots received ({pv.lots.length}{waiting.length ? ` · ${waiting.length} waiting for a decision` : ''})</summary>
src/modules/production/ui/ReceiptPlan.tsx:236:    const remark = window.prompt(`${d === 'USE' ? 'Use' : d === 'DEBIT_NOTE' ? 'Debit note' : 'Reject'} – lot ${r.section} ${r.measuredLengthMm} mm × ${r.nos} (${r.receiptNo}). Remark:`);
src/modules/production/ui/ReceiptPlan.tsx:242:    onDone(res.success, res.success ? `Lot ${r.receiptNo} ${r.section}: ${d.replace('_', ' ').toLowerCase()}.` : res.error);
src/modules/production/ui/ReceiptPlan.tsx:246:      <h3 className="mb-1 font-semibold">Received lots – decision needed ({rows.length})</h3>
src/modules/production/ui/ReceiptPlan.tsx:247:      {!rows.length && <p className="text-xs text-slate-500">No lot waiting for a decision.</p>}
src/modules/production/ui/ReceiptPlan.tsx:276:      <p className="mt-1 text-xs text-slate-500">Until a lot is decided the planner uses the OK lots first; undecided lots are never on a cutting plan.</p>
src/modules/qa/server/dossier.ts:222:      ['NCR no.', 'Raised', 'Lot / mark', 'Defect', 'Disposition', 'Root cause', 'Corrective action', 'Closed'],
src/modules/qa/server/labLots.ts:144:        : `No mill TC for this lot – NABL test to be arranged${ref ? ` · Reference – previous purchase, ${tcLabel(ref)}, not this material` : ''}`;
src/modules/qa/server/labLots.ts:189:  if (!l) throw new UserError(`Lot ${lot} not found.`);
src/modules/qa/server/labLots.ts:191:  if (!s) throw new UserError(`Sample ${sampleNo} not found in ${lot}.`);
src/modules/qa/server/labLots.ts:206:    const n = (await raiseNcr(l.orderId, { lotType: 'ORDER', markNo: s.markNo, stage: kind === 'CHEM' ? 'CHEMICAL_TEST' : 'MECHANICAL_TEST', defect: `${kind === 'CHEM' ? 'Chemical' : 'Mechanical'} test F
src/modules/qa/server/labLots.ts:217:    await tx.editLog.create({ data: { tableName: 'lab_test_results', recordId: l.orderId, fieldName: `${lot} ${sampleNo}`, oldValue: null, newValue: `${vals.map((x) => `${x.p.param}=${x.v} ${x.r}`).join(
src/modules/qa/server/labLots.ts:219:  return `${lot} ${sampleNo}: ${ov === 'FAIL' ? 'FAIL – NCR raised to Admin; the lot is blocked from the inspection offer until the NCR is closed' : ov === 'PASS' ? 'Pass' : 'saved (other parameters pe
src/modules/qa/server/phase2.ts:249:  if (!(lotType in LOT_TYPE_LABEL)) throw new UserError('Pick the lot.');
src/modules/qa/server/phase2.ts:399:  const allLots = [...lots.rmLots.map((l) => ['RM_LOT', l] as const), ...lots.stockLots.map((l) => ['STOCK', l] as const), ...lots.fabLots.map((l) => ['FAB_LOT', l] as const), ...lots.galvLots.map((l) => 
src/modules/qa/server/phase2.ts:475:      .join(', ')}${short.length > 8 ? ` +${short.length - 8} more` : ''}. Record the 4.1 release for this fab lot on the order's "QA records & compliance" tab (or the order-level release on the QAP tab).
src/modules/qa/server/service.ts:62:    fabLots: galv.filter((g) => g.direction === 'OUT').map((g) => ({ id: g.id, label: `Fab lot – galv challan ${g.challanNo} (${ymd(g.challanDate)})`, marks: [...new Set(g.lines.map((l) => up(l.markNo))
src/modules/qa/server/service.ts:63:    galvLots: galv.filter((g) => g.direction === 'IN').map((g) => ({ id: g.id, label: `GI lot – challan ${g.challanNo} (${ymd(g.challanDate)})${g.jobWorker ? ` · ${g.jobWorker}` : ''}`, marks: [...new 
src/modules/qa/ui/CheckLinesPage.tsx:34:  if (l.sampling === 'PER_LOT') return `${l.sampleN ?? 1} per lot`;
src/modules/qa/ui/NcrRegister.tsx:47:          <p className="text-xs text-slate-500">Raised automatically when a reading is outside its acceptance limit (QA check lines). An open NCR blocks the inspection call of its lot / mark.</p>
src/modules/qa/ui/NcrRegister.tsx:67:              {['NCR no.', ...(orderId ? [] : ['Order']), 'Raised', 'Lot', 'Mark', 'Defect', 'Disposition', 'Root cause / action', 'Status', ''].map((h) => (
src/modules/qa/ui/NcrRegister.tsx:199:          <label className={labelCls} htmlFor="rn-lot">Lot</label>
src/modules/qa/ui/NcrRegister.tsx:200:          <select id="rn-lot" className={fieldCls} value={v.lot} onChange={set('lot')}>
src/modules/qa/ui/QaComplianceTab.tsx:64:        note="Production is not blocked: material moves on with the flag showing. The inspection call / offer cannot be raised for a lot that still has an open item. Upload the record below to close 
src/modules/qa/ui/QaComplianceTab.tsx:97:              <span className={h.releasedDate ? 'text-emerald-700' : 'font-semibold text-rose-700'}>{h.releasedDate ? `released ${h.releasedDate}` : h.sl === '4.1' ? 'not released for the whole order
src/modules/qa/ui/QaComplianceTab.tsx:122:                {['Date', 'Format', 'Lot', 'Mark', 'Report no.', 'Result', 'File', 'By', ''].map((h) => (
src/modules/qa/ui/QaComplianceTab.tsx:277:              <span className={labelCls}>Lot</span>
src/modules/qa/ui/QaComplianceTab.tsx:306:            <span className={labelCls}>Mark no. (blank = whole lot)</span>
src/modules/qa/ui/QaPhase2Panels.tsx:16:      <p className="text-sm font-bold text-slate-700">Sampling counters (per lot)</p>
src/modules/qa/ui/QaPhase2Panels.tsx:21:        <p className="mt-2 text-xs text-slate-500">No lot with a sampling rule yet.</p>
src/modules/qa/ui/QaPhase2Panels.tsx:26:              <tr>{['Check', 'Lot', 'Required', 'Done', ''].map((h) => <th key={h} className="px-3 py-1">{h}</th>)}</tr>
src/modules/qa/ui/QaPhase2Panels.tsx:57:          <p className="text-sm font-bold text-slate-700">4.1 Release for galvanizing – per fab lot</p>
src/modules/qa/ui/QaPhase2Panels.tsx:128:    <Modal title="4.1 release for a fab lot" onClose={onClose}>
src/modules/qa/ui/QaPhase2Panels.tsx:154:          <label className={labelCls} htmlFor="fr-lines">Marks and pieces of the fab lot (one per line: mark pieces)</label>
src/modules/qa/ui/QapParamsPanel.tsx:110:          <p className="text-xs text-slate-500">{view.lines.length} lines · {view.lines.reduce((a, l) => a + l.params.length, 0)} parameters · record each check against its lot; limits are checked 
src/modules/qa/ui/QapParamsPanel.tsx:264:          <tr>{['Date', 'Lot / mark / ref', ...shown.map((p) => p.code), 'Result', 'File', 'By', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</tr>
src/modules/qa/ui/QapParamsPanel.tsx:349:              <span className={labelCls}>Lot</span>
src/modules/qa/ui/QapParamsPanel.tsx:364:            <datalist id="qap-marks">{(lot?.marks ?? []).map((m) => <option key={m} value={m} />)}</datalist>
src/modules/qa/ui/QapStageChecks.tsx:62:  const [lotKey, setLotKey] = useState(lots[0] ? `${lots[0].lotType}:${lots[0].id}` : '');
src/modules/qa/ui/QapStageChecks.tsx:103:          <select className={`${fieldCls} h-8 max-w-sm py-1`} value={lotKey} onChange={(e) => setLotKey(e.target.value)} aria-label="Lot">
src/modules/qa/ui/QapStageChecks.tsx:110:        {lots.length === 1 && lot && <span className="text-slate-600">Lot: <b>{lot.label}</b></span>}
src/modules/qa/ui/QapStageChecks.tsx:111:        {!lots.length && <span className="text-slate-600">Whole order (record against the lot or the order with the mark)</span>}
src/modules/qa/ui/ToBeArrangedList.tsx:38:            <th className="px-4 py-1">Lot</th>
src/modules/register/ui/RegisterView.tsx:85:            <span className="rounded-lg border border-slate-200 px-3 py-2"><b>{lots.length}</b> planning lots</span>
src/modules/register/ui/RegisterView.tsx:98:            <h2 className="mb-1 text-sm font-bold text-slate-700">Planning lots and MC</h2>
src/modules/register/ui/RegisterView.tsx:128:            <h2 className="mb-1 text-sm font-bold text-slate-700">BOM against planning (one row per mark per lot)</h2>
src/modules/registers/server/galvLots.ts:212:  if (!Number.isInteger(outId) || !Number.isInteger(inId)) throw new UserError('Choose the lot (OUT challan) and the IN challan.');
src/modules/registers/server/galvLots.ts:220:    if (await tx.galvLotLink.findUnique({ where: { outChallanId_inChallanId: { outChallanId: outId, inChallanId: inId } } })) throw new UserError('This IN challan is already linked to the lot –
src/modules/registers/server/galvLots.ts:252:    if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
src/modules/registers/server/galvLots.ts:273:      if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
src/modules/registers/server/galvLots.ts:274:      if (c.vendorId !== null && c.vendorId !== vendor.id) throw new UserError('The lot belongs to another galvaniser.');
src/modules/registers/server/galvLots.ts:278:        if (had) throw new UserError(`Zinc for this lot is already issued (#${had.id}). Not entered again – correct that entry instead.`);
src/modules/registers/ui/GalvLotsPage.tsx:33:export function GalvLotsPage({ role, lotNos = {} }: { role: string; /** challan id -> G-nn lot no. (tmpl_settings series) */ lotNos?: Record<number, string> }) {
src/modules/registers/ui/GalvLotsPage.tsx:66:        sub="Out: lot from items cleared at hold point 4.1 (one OUT challan = one lot; material + zinc on the same challan). In: receipt against the lot (IN challans linked to their lots)."
src/modules/registers/ui/GalvLotsPage.tsx:86:          head={['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'Black due kg', 'Galv received kg', 'Actual zinc %', 'Contract zinc %', 'Zinc required kg', 'Zinc issued kg', .
src/modules/registers/ui/GalvLotsPage.tsx:91:            `${b.lots} (${b.openLots})`,
src/modules/registers/ui/GalvLotsPage.tsx:98:            <span key="r">{kg(b.zincRequiredKg)}{b.lotsWithoutPct > 0 && <span className="block text-[10px] text-amber-700">{b.lotsWithoutPct} lot(s) without %</span>}</span>,
src/modules/registers/ui/GalvLotsPage.tsx:107:      <Card title="Lots (OUT challans)">
src/modules/registers/ui/GalvLotsPage.tsx:109:          exportName="galvanising-lots"
src/modules/registers/ui/GalvLotsPage.tsx:110:          searchPlaceholder="Search lot, order, galvaniser"
src/modules/registers/ui/GalvLotsPage.tsx:112:          rootLabel="All lots"
src/modules/registers/ui/GalvLotsPage.tsx:115:            { key: 'OPEN', label: 'Open lots', tone: 'due' },
src/modules/registers/ui/GalvLotsPage.tsx:123:            { key: 'lot', label: 'Lot G-nn (OUT challan)' },
src/modules/registers/ui/GalvLotsPage.tsx:125:            { key: 'order', label: 'Orders in lot', filter: true },
src/modules/registers/ui/GalvLotsPage.tsx:183:              <b>Receipts (IN challans) against lot {lotOpen.challanNo}</b>
src/modules/registers/ui/GalvLotsPage.tsx:224:function ZincPctCell({ lot, canEdit, onSave }: { lot: GalvOverview['lots'][number]; canEdit: boolean; onSave: (v: string) => Promise<boolean> }) {
src/modules/registers/ui/GalvLotsPage.tsx:235:    <span className="inline-flex items-center gap-1" title={lot.pctNote ?? (lot.pctSource === 'MASTER' ? 'From Costing Master – type to override for this lot' : undefined)}>
src/modules/registers/ui/GalvLotsPage.tsx:237:        aria-label={`Contract zinc % of lot ${lot.challanNo}`}
src/modules/registers/ui/GalvLotsPage.tsx:242:        onBlur={() => { if (v !== (lot.lotZincPct === null ? '' : String(lot.lotZincPct))) void onSave(v); }}
src/modules/registers/ui/GalvLotsPage.tsx:265:    if (!r.data.length) return onError('No open lot of this galvaniser to propose (or the trip is fully linked).');
src/modules/registers/ui/GalvLotsPage.tsx:275:        return onError(`Lot ${data.lots.find((l) => String(l.id) === r.outId)?.challanNo ?? r.outId}: ${res.error}`);
src/modules/registers/ui/GalvLotsPage.tsx:285:    <Card title="Link a trip (IN challan) to its lot(s)">
src/modules/registers/ui/GalvLotsPage.tsx:304:              <select aria-label="Lot" className={fieldCls} value={r.outId} onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, outId: e.target.value } : x)))}>
src/modules/registers/ui/GalvLotsPage.tsx:305:                <option value="">Lot…</option>
src/modules/registers/ui/GalvLotsPage.tsx:319:            <Button type="button" variant="outline" onClick={() => setRows([...rows, { outId: '', blackKg: '', galvKg: '', pieces: '' }])}>Add lot</Button>
src/modules/registers/ui/GalvLotsPage.tsx:350:          <select aria-label="Against lot" className={fieldCls} value={f.outChallanId} onChange={(e) => setF({ ...f, outChallanId: e.target.value })}>
src/modules/registers/ui/GalvLotsPage.tsx:351:            <option value="">Against lot (optional)</option>
src/modules/registers/ui/GalvLotsPage.tsx:354:          <input aria-label="Lot reference" className={fieldCls} placeholder="Lot / challan ref" value={f.lotRef} onChange={(e) => setF({ ...f, lotRef: e.target.value })} />
src/modules/registers/ui/GalvLotsPage.tsx:360:        head={['Date', 'Galvaniser', 'Kg', ...(money ? ['Rate Rs/kg'] : []), 'Against lot', 'Ref', 'Doc no.', 'By', '']}
src/modules/rm/columns.ts:17:  REJECTED: 'Reject (whole lot)',
src/modules/rm/columns.ts:137:  /** "Allocated to": orders sharing the lot's bars (Puja 06-12-2026). */
src/modules/rm/server/lotAllocations.ts:208:            newValue: w.next.length ? w.next.map((x) => `${x.orderId ?? 'FREE'}:${x.bars} ${x.basis}`).join(', ') : 'none (lot rejected)',
src/modules/rm/server/lotAllocations.ts:244:    return notes.length ? `Lot allocation saved; reservation not updated for ${notes.join('; ')}` : null;
src/modules/rm/server/lotAllocations.ts:246:    console.error('[rm] lot allocation', e);
src/modules/rm/server/lotAllocations.ts:247:    return `Lot allocation not updated: ${(e as Error).message}`;
src/modules/rm/server/lotAllocations.ts:256:  if (!hasAnyRole(user.role, ['Admin', 'Production'])) throw new UserError('Only Admin or Factory can re-allocate a lot.');
src/modules/rm/server/lotAllocations.ts:259:  if (!(await lotAllocTable())) throw new UserError('Lot allocation is not set up yet (migration 20261211230000_rm_lot_allocations).');
src/modules/rm/server/lotAllocations.ts:261:  if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/lotAllocations.ts:262:  if (lot.decision === 'REJECTED') throw new UserError('A rejected lot is not stock – it cannot be allocated.');
src/modules/rm/server/lotAllocations.ts:299:  if (!hasAnyRole(user.role, ['Admin', 'Production'])) throw new UserError('Only Admin or Factory can re-allocate a lot.');
src/modules/rm/server/lotAllocations.ts:302:  if (!(await lotAllocTable())) throw new UserError('Lot allocation is not set up yet.');
src/modules/rm/server/lotAllocations.ts:331:  if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/lotDecisions.ts:19:  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can decide a lot.');
src/modules/rm/server/lotDecisions.ts:27:      if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/lotDecisions.ts:29:      const next = decision === 'USE' ? (lot.lengthStatus === 'SHORT' ? 'ACCEPTED_REPLANNED' : 'ACCEPTED') : decision === 'DEBIT_NOTE' ? 'DEBIT_NOTE' : 'REJECTED';
src/modules/rm/server/lotDecisions.ts:31:      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision (flag decided)', `${lot.decision}${lot.overrideRemark ? `: ${lot.overrideRemark}` : ''}`, `${decision} -> ${next}: ${remark}`);
src/modules/rm/server/receipts.ts:306:        const label = `Lot ${n + 1}`;
src/modules/rm/server/receipts.ts:332:    if (lots.length === 0) throw new UserError('Add at least one lot (section, lengths, nos).');
src/modules/rm/server/receipts.ts:334:    await assertPlausibleWeights(lots.map((l, n) => ({ label: `Lot ${n + 1} (${l.sectionLabel})`, sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, nos: l.nos, wtKg: l.wtKg })));
src/modules/rm/server/receipts.ts:376:    if ('error' in run) notes.push(`Lots saved as "Received – pending mapping": ${run.error}`);
src/modules/rm/server/receipts.ts:382:      if (rp.length) notes.push(`${rp.length} short lot(s) accepted re-planned (debit note for the short length).`);
src/modules/rm/server/receipts.ts:383:      if (rj.length) notes.push(`${rj.length} lot(s) rejected in whole: ${rj.map((m) => `${m.sectionLabel} ${m.measuredLengthMm} mm x ${m.nos}`).join(', ')}. See the reason on the lot.`);
src/modules/rm/server/receipts.ts:386:    if (over.length) notes.push(`${over.length} lot(s) longer than ordered + ${settings.tolPlusMm} mm: accepted, check the supplier's invoice weight.`);
src/modules/rm/server/receipts.ts:408:    if ('error' in run) notes.push(`Lots not mapped: ${run.error}`);
src/modules/rm/server/receipts.ts:414:    notes.push(`RM lots not re-mapped: ${(e as Error).message}`);
src/modules/rm/server/receipts.ts:419:/** Re-run the allocation of the order's lots after a remap (other orders' reservations re-run; this order's by the caller). */
src/modules/rm/server/receipts.ts:431:    if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/receipts.ts:432:    if (lot.decision === 'DELETED') throw new UserError('This lot was deleted (approved) – it is kept only for the audit.');
src/modules/rm/server/receipts.ts:438:      const clear = wanted === 'AUTO' && (!!lot.overrideRemark || lot.decision === 'VENDOR_HOLD');
src/modules/rm/server/receipts.ts:442:      if (clear) await audit(tx, user, 'rm_receipt_lots', lotId, 'override', `${lot.decision}: ${lot.overrideRemark}`, 'cleared (auto decision)');
src/modules/rm/server/receipts.ts:444:      if (!isAdminRole(user.role)) throw new UserError('Only an Admin can override the lot decision.');
src/modules/rm/server/receipts.ts:447:      if (lot.lengthStatus === 'SHORT' && wanted === 'ACCEPTED') throw new UserError('A short lot cannot be accepted as is (no negative tolerance). Use Accept – re-planned (debit note) or Reject.');
src/modules/rm/server/receipts.ts:449:      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision (Admin override)', `${lot.decision} (auto ${lot.autoDecision ?? '–'})`, `${wanted}: ${remark}`);
src/modules/rm/server/receipts.ts:468:    if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/receipts.ts:471:    if (qa || ncr) throw new UserError(`Lot of ${lot.receipt.receiptNo} is in use (${qa} QA record(s), ${ncr} NCR(s)) – it cannot be edited.`);
src/modules/rm/server/receipts.ts:485:    const names: Record<string, string> = { measuredLengthMm: 'length received (mm)', nos: 'pieces', wtKg: 'lot kg (standard)', heatNo: 'heat no' };
src/modules/rm/server/receipts.ts:528:    if (qa || ncr) throw new UserError(`Receipt ${r.receiptNo} is in use (${qa} QA record(s), ${ncr} NCR(s) on its lots) – it cannot be deleted.`);
src/modules/rm/server/receipts.ts:626:  const nabl = await nablOpenLots(prisma, { rmLotIds: rows.flatMap((r) => r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => l.id)) });
src/modules/rm/server/receipts.ts:627:  const weighed = await import('./receiptWeight').then((m) => m.weighedKgOf(rows.flatMap((r) => r.lots.map((l) => l.id)))).catch(() => new Map<number, number>());
src/modules/rm/server/receipts.ts:628:  const allocs = await lotAllocationViews(rows.flatMap((r) => r.lots.map((l) => l.id))).catch(() => new Map<number, LotAllocView[]>());
src/modules/rm/server/receipts.ts:753:    if (lots.length === 0) throw new UserError('No accepted RM lots: every lot is rejected or pending. See the reason on each lot.');
src/modules/rm/server/receipts.ts:880:    decision: txt(sql`(CASE l.decision WHEN 'REJECTED' THEN 'Reject (whole lot)' WHEN 'DEBIT_NOTE' THEN 'Accepted on debit note' WHEN 'ACCEPTED_REPLANNED' THEN 'Accept – re-planned' WHEN 'PENDING' THE
src/modules/rm/ui/CrossOrderPages.tsx:88:                    {realloc && r.decision !== 'Reject (whole lot)' && <ReallocateButton lotId={r.id} label={`${r.receiptNo} · ${r.section} ${r.measuredLengthMm} mm × ${r.nos}`} onDone={() => setRe
src/modules/rm/ui/CrossOrderPages.tsx:100:        text="Every RM lot received with its measured length. Short lots must be rejected or taken on a debit note. Add receipts and re-plan from each order's RM Receipt tab."
src/modules/rm/ui/CrossOrderPages.tsx:103:        tableId="rm-lots"
src/modules/rm/ui/CrossOrderPages.tsx:113:            <Kpi label="Lots" value={fmtNum(total, 0)} />
src/modules/rm/ui/CrossOrderPages.tsx:117:              label="Short lots"
src/modules/rm/ui/LotAllocation.tsx:113:    <Modal title={`Re-allocate lot: ${label}`} onClose={onClose} wide>
src/modules/rm/ui/LotMappingPanel.tsx:20:      payload={{ lotId: lot.id, lotLabel: `${lot.sectionLabel ?? lot.sectionKey} ${lot.measuredLengthMm} mm x ${lot.nos}` }}
src/modules/rm/ui/LotMappingPanel.tsx:24:          <label className={labelCls} htmlFor={`lr-${lot.id}`}>Decision wanted (whole lot)</label>
src/modules/rm/ui/LotMappingPanel.tsx:25:          <select id={`lr-${lot.id}`} className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
src/modules/rm/ui/LotMappingPanel.tsx:26:            <option value="REJECTED">Reject the lot</option>
src/modules/rm/ui/LotMappingPanel.tsx:50:    <Card title="Auto-mapping of received lots">
src/modules/rm/ui/LotMappingPanel.tsx:61:              head={['GRN', 'Lot length', 'Nos', 'Planned pattern', 'Re-planned pattern', 'Pcs +/–', 'Scrap kg', 'Scrap %', 'Decision', 'Reason', ...(canRequest ? [''] : [])]}
src/modules/rm/ui/LotMappingPanel.tsx:109:            <h4 className="mb-1 text-xs font-bold text-slate-700">Debit notes for accepted short lots</h4>
src/modules/rm/ui/PlanningSettingsForm.tsx:26:  { key: 'replanScrapLimitPct', label: 'Re-plan scrap limit', unit: '%', help: 'RM receipt: a short lot is "Accept – re-planned" when re-nesting adds at most this much scrap over the planned p
src/modules/rm/ui/ReceiptTab.tsx:103:        <Kpi label="Short lots" value={fmtNum(allLots.filter((l) => l.lengthStatus === 'SHORT').length, 0)} tone={allLots.some((l) => l.lengthStatus === 'SHORT') ? 'red' : undefined} />
src/modules/rm/ui/ReceiptTab.tsx:147:                      if (window.confirm(`Delete receipt ${r.receiptNo} and its lots? It stays in the audit log.`)) void run(() => deleteReceiptAction(r.id));
src/modules/rm/ui/ReceiptTab.tsx:157:        {receipts.length > 0 && <ReceiptLotsTable receipts={receipts} kgm={opts?.sectionKgm ?? {}} canDecide={can(role, 'lot.decide')} onEdit={setEditLot} orderLabel={opts?.orderLabel ?? `Order ${orderId
src/modules/rm/ui/ReceiptTab.tsx:161:      <LotMappingPanel receipts={receipts} mapping={mapping} orderId={orderId} canRequest={!can(role, 'lot.decide') && can(role, 'receipt.edit')} />
src/modules/rm/ui/ReceiptTab.tsx:184:            {plan.stale && <Notice tone="amber">Receipts, lot decisions or the BOM changed after this plan. Click Re-plan to update it.</Notice>}
src/modules/rm/ui/ReceiptTab.tsx:412:            <span className={labelCls}>Lots (one row per section + length)</span>
src/modules/rm/ui/ReceiptTab.tsx:432:                          aria-label={`Lot ${i + 1} PO line`}
src/modules/rm/ui/ReceiptTab.tsx:447:                        <select aria-label={`Lot ${i + 1} section`} className={fieldCls} value={l.section} onChange={(e) => setLot(i, 'section', e.target.value)}>
src/modules/rm/ui/ReceiptTab.tsx:455:                        <input aria-label={`Lot ${i + 1} ordered length`} list={`ord-${i}`} inputMode="numeric" className={`${fieldCls} w-28`} value={l.orderedLengthMm} onChange={(e) => setLot(i, 'ordere
src/modules/rm/ui/ReceiptTab.tsx:463:                        <input aria-label={`Lot ${i + 1} measured length`} inputMode="numeric" className={`${fieldCls} w-28`} value={l.measuredLengthMm} onChange={(e) => setLot(i, 'measuredLengthMm', e.t
src/modules/rm/ui/ReceiptTab.tsx:466:                        <input aria-label={`Lot ${i + 1} nos`} inputMode="numeric" className={`${fieldCls} w-20`} value={l.nos} onChange={(e) => setLot(i, 'nos', e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:469:                        <input aria-label={`Lot ${i + 1} weight`} inputMode="decimal" className={`${fieldCls} w-24`} value={l.wtKg} onChange={(e) => setLot(i, 'wtKg', e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:472:                        <input aria-label={`Lot ${i + 1} heat no`} maxLength={50} className={`${fieldCls} w-24`} value={l.heatNo} onChange={(e) => setLot(i, 'heatNo', e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:477:                          <button type="button" aria-label={`Remove lot ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => setLots((ls) => ls.filter((_, j) => j !== i))}
src/modules/rm/ui/ReceiptTab.tsx:492:            <p className="mt-2 text-xs font-medium text-amber-800">Short lots are not rejected at entry: they are re-nested against the open demand and decided as a whole lot on save.</p>
src/modules/rm/ui/ReceiptTab.tsx:507:  const [decision, setDecision] = useState<string>(lot.overrideRemark ? lot.decision : 'AUTO');
src/modules/rm/ui/ReceiptTab.tsx:515:    <Modal title={`Lot: ${lot.sectionLabel ?? lot.sectionKey} · ${lot.measuredLengthMm}/${lot.orderedLengthMm} mm · ${lot.nos} nos`} onClose={onClose}>
src/modules/rm/ui/ReceiptTab.tsx:528:          Auto decision: <strong>{lot.autoDecision ? DECISION_LABELS[lot.autoDecision] : 'pending'}</strong>. {lot.decisionReason}
src/modules/rm/ui/ReceiptTab.tsx:532:            <label className={labelCls} htmlFor="lot-dec">Decision (whole lot)</label>
src/modules/rm/ui/ReceiptTab.tsx:533:            <select id="lot-dec" className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
src/modules/rm/ui/ReceiptTab.tsx:546:            <label className={labelCls} htmlFor="lot-rm">Override remark (goes to the Audit Log)</label>
src/modules/rm/ui/ReceiptTab.tsx:547:            <input id="lot-rm" maxLength={1000} required={overriding} className={fieldCls} value={remark} onChange={(e) => setRemark(e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:550:        {(lot.decision === 'ACCEPTED_REPLANNED' || lot.decision === 'DEBIT_NOTE' || decision === 'ACCEPTED_REPLANNED') && (
src/modules/rm/ui/ReceiptTab.tsx:552:            <label className={labelCls} htmlFor="lot-dn">Debit note no{lot.debitKg ? ` (${lot.debitKg} kg${lot.debitAmount !== null ? `, Rs ${lot.debitAmount}` : ''})` : ''}</label>
src/modules/rm/ui/ReceiptTab.tsx:553:            <input id="lot-dn" maxLength={100} className={fieldCls} value={dn} onChange={(e) => setDn(e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:556:        {!isAdmin && <p className="text-xs text-slate-500">Only an Admin can override the lot decision.</p>}
src/modules/rm/ui/ReceiptTables.tsx:70:        return <span title="Typed weighbridge figure – not used as the lot kg">{fmtNum(l.weighedKg, 0)}{std > 0 ? <span className="text-slate-500"> ({d >= 0 ? '+' : ''}{fmtNum(d, 0)} kg, {d >= 0 ? '+
src/modules/rm/ui/ReceiptTables.tsx:156:  return <FilterTable rows={rows} cols={cols} toggles={toggles} rowKey={(l) => l.id} fileName="rm-receipt-lots" empty="No RM received yet." />;
src/modules/satya/server/access.ts:169:  rm_receipt_lots: 'Material received (lot)',
src/modules/satya/server/stockCheck.ts:79:    rows.push({ group: 'AT_PARTY', key: `PARTY:G:${b.party}`, section: 'Black steel for galvanising', lengthMm: null, pcs: 0, kg: Math.round(b.blackDueKg), onOrder: null, location: b.party, verified
src/modules/satya/server/summary.ts:128:      rows.push({ key: `UNCUT_ASSIGNED|${o.orderId}`, group: 'UNCUT_ASSIGNED', orderId: o.orderId, poNumber: o.poNumber, party: o.party, markNo: null, partCode: null, section: 'All sections (RM lots +
src/modules/satya/ui/ProductionStagesPage.tsx:575:            empty={`Nothing ready for ${def.label.toLowerCase()}${stage === 'GALVANISING' ? ' (only lots cleared at hold point 4.1)' : ''}.`}
src/modules/satya/ui/QcPage.tsx:64:            { key: 'awaiting41', label: 'Lots awaiting 4.1 release', count: t.awaiting41, countLabel: 'order(s)', tone: t.awaiting41 ? 'due' : 'ok', sub: 'Release on the order compliance view' },
src/modules/satya/ui/QcPage.tsx:129:      <Card title="RM lots – TC route and grade">
src/modules/satya/ui/QcPage.tsx:131:          exportName={`qc-rm-lots${order ? `-${order.poNumber}` : ''}`}
src/modules/satya/ui/QcPage.tsx:132:          searchPlaceholder="Search lot, heat, status"
src/modules/satya/ui/QcPage.tsx:133:          empty="No RM lot received against these orders."
src/modules/satya/ui/QcPage.tsx:136:            { key: 'lot', label: 'RM lot/heat', filter: false },
src/modules/satya/ui/QcPage.tsx:145:            values: { order: l.poNumber, lot: `${l.lot}${l.heatNo ? ` · heat ${l.heatNo}` : ''}`, route: l.tcRoute, grade: l.grade, chem: l.chemical, mech: l.mechanical, status: l.status },
src/modules/satya/ui/QcPage.tsx:157:        <Link className="text-blue-700 underline" href="/factory/galvanising">Galvanising lots</Link>
src/modules/satya/ui/SummaryPage.tsx:24:  sub: money && node.avgRsPerKg !== null ? `wtd avg Rs ${node.avgRsPerKg}/kg (lot purchase rate)` : undefined,
src/modules/stores/server/entryDelete.ts:113:    if (!l) throw new UserError('RM lot not found.');
src/modules/stores/server/entryDelete.ts:184:    if (!l) throw new UserError('RM lot not found.');
src/modules/stores/server/galvDrill.ts:92:  if (!out || out.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
src/modules/stores/server/galvDrill.ts:94:  if (out.vendorId !== null && inn.vendorId !== null && out.vendorId !== inn.vendorId) throw new UserError('The IN challan is from a different galvaniser than the lot.');
src/modules/stores/server/galvDrill.ts:129:  if (!Number.isInteger(outId) || !Number.isInteger(inId)) throw new UserError('Pick the lot and the IN challan.');
src/modules/stores/server/galvDrill.ts:153:  if (d.linked) linkNote = 'IN challan already linked to this lot – adjust the link on the lots page if the kg changed.';
src/modules/stores/server/galvDrill.ts:154:  else if (w.blackKg === null) linkNote = 'No black kg on the OUT items – link the lot on the lots page.';
src/modules/stores/server/galvDrill.ts:160:      linkNote = `Pieces received; lot link not saved – ${e instanceof Error ? e.message : 'error'}`;
src/modules/stores/server/inward.ts:385:  if (decision === 'ACCEPT' && !remark) throw new UserError('Give a remark for accepting a lot the auto-mapping would reject.');
src/modules/stores/server/inward.ts:388:    if (!lot) throw new UserError('Lot not found.');
src/modules/stores/server/inward.ts:736:  return rs.sort((a, b) => b.id - a.id).map((r) => ({ id: r.id, receiptNo: r.receiptNo, date: ymd(r.receiptDate), supplier: r.supplier, lots: r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${
src/modules/stores/server/receiptImport.ts:69:  const head = ['Row in file', 'Status', 'Problems', 'Item', 'Qty', 'UOM', 'Date', 'Type', 'Vendor', 'Invoice', 'Rate', 'Size', 'Grade', 'Lot / heat', 'PO', 'Remarks'];
src/modules/stores/server/receiptImport.ts:90:  const head = ['Item', 'Qty', 'UOM', 'Date', 'Type', 'Vendor', 'Invoice no', 'Size', 'Grade', 'Lot / heat', 'PO', 'Remarks'];
src/modules/stores/ui/GalvReceiveDrill.tsx:60:          : `${d.receivedPcs} pcs received${d.shortPcs ? `, ${d.shortPcs} pcs short (stays as balance on the lot)` : ''}.${d.linked ? ' Lot link saved.' : ''}${d.linkNote ? ` ${d.linkNote}` : ''
src/modules/stores/ui/GalvReceiveDrill.tsx:74:          <span className="rounded bg-blue-50 px-2 py-0.5 text-lg font-bold text-blue-900">{data.lot.lotNo ?? data.lot.challanNo}</span>
src/modules/stores/ui/GalvReceiveDrill.tsx:75:          <span className="text-sm text-slate-600">OUT {data.lot.challanNo} · {data.lot.date} · {data.lot.galvaniser ?? '–'} · {data.lot.poNumber}</span>
src/modules/stores/ui/GalvReceiveDrill.tsx:77:        <div className="text-sm text-slate-600">IN challan <b>{data.inn.challanNo}</b> · {data.inn.date}{data.inn.galvKg !== null ? ` · ${kg(data.inn.galvKg)} on challan` : ''}{data.linked ? '
src/modules/stores/ui/GalvReceiveDrill.tsx:79:          {(['Lot', 'Pieces', 'Weigh', 'Decide'] as const).map((l, i) => (
src/modules/stores/ui/GalvReceiveDrill.tsx:135:          <p className="text-xs text-slate-500">Norm {w.normPct ?? '–'} % ({data.lot.contractZincPct !== null ? 'contract zinc % of the lot' : 'zinc norm by thickness'}); band ± {data.settin
src/modules/stores/ui/GalvReceiveDrill.tsx:155:          <p className="text-xs text-slate-500">Short: the rest stays as balance on the lot (piece short, lot shortage in bill match). Reject: nothing is received; the pieces stay at the galvan
src/modules/tmpl/server/galv.ts:77:        .join(', ')}. Record the 4.1 release for the fab lot on the order's QA records & compliance tab first.`,
src/modules/tmpl/server/qcEmail.ts:37:      { label: 'Lots awaiting 4.1 release', value: String(t.awaiting41) },
src/modules/tmpl/server/qcEmail.ts:41:    lots: ov.lots.map((l) => [`${l.lot}${l.heatNo ? ` / ${l.heatNo}` : ''}`, l.tcRoute, l.grade, l.chemical, l.mechanical, l.status]),
src/modules/tmpl/server/qcEmail.ts:63:  const body = ['Dear Sir / Madam,', '', `Please find attached the QC summary (checks, NCRs and RM lots) for PO ${o.poNumber}.`, '', 'Thanking you,', 'For Ceebuild Company Private Limited'].join('\n');
src/modules/tmpl/server/rm.ts:12:/** Fill the receipt's lots from one TC's heats. Returns the lots filled. */
src/modules/tmpl/server/settings.ts:79:  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new UserError('Lot numbering from: give a date.');
src/modules/tmpl/ui/TmplSettingsCard.tsx:22:        <L label="Galvanising lot prefix"><input name="galvLotPrefix" defaultValue={s.galvLotPrefix} className={field} /></L>
src/modules/tmpl/ui/TmplSettingsCard.tsx:23:        <L label="Lot numbering from (OUT challan date)"><input name="galvLotFrom" type="date" defaultValue={s.galvLotFrom} className={field} /></L>
src/modules/vendor/server/notices.ts:274:  const weighed = await import('@/modules/rm/server/receiptWeight').then((m) => m.weighedKgOf(r.lots.map((l) => l.id))).catch(() => new Map<number, number>());
src/modules/vendor/ui/VendorDetailPage.tsx:85:          <Kpi label="Lots rejected" value={p.lotsRejected} href={id ? drillHref('vendor-rejected', `/admin/vendors/${id}`, { vendor: id }) : undefined} />
src/modules/vendor/ui/VendorNoticesPanel.tsx:12:const DEC_TEXT: Record<string, string> = { REJECTED: 'Rejected – whole size lot', ON_HOLD: 'On hold', ACCEPTED_DEBIT: 'Accepted with debit' };
src/modules/vendor/ui/VendorNoticesPanel.tsx:67:              {can(role, 'lot.decide') && n.status !== 'CLOSED' && <Button onClick={() => setClosing(n)}>Outcome…</Button>}
src/modules/vendor/ui/VendorNoticesPanel.tsx:152:        {outcome === 'DEBIT_NOTE' && <p className="text-xs text-slate-600">A debit note PDF ({rs(n.debitAmount)} before GST) is generated, mailed to the vendor with accounts in copy (when mai
src/modules/vendor/ui/VendorsPage.tsx:69:                  {['Code', 'Vendor', 'Type', 'Status', 'To fill in', 'GSTIN', 'State', 'Mobile / WhatsApp', 'Quality e-mail', 'Supplies', 'Receipts', 'Discrepancy %', 'Lots rejected', 'Avg delay (d)
src/modules/vendor/ui/VendorsPage.tsx:111:        <p className="mt-2 text-[11px] text-slate-500">Score (0–100, auto): receipts with discrepancy, lots rejected, delay vs delivery schedule and response time to discrepancy notices; weights i
```

## 2. Code identifiers (lotId, lotType, LotRow …) – every line

```
src/app/(ops)/accounts/bill-match/page.tsx:55:        sub={`Every Tally T06 bill matched to its challans: galvaniser = challan (black sent) / received (lot links) / bill, on ${v.basis === 'BLACK' ? 'b
src/app/(ops)/accounts/bill-match/page.tsx:125:                {r.matchedChallans.length > 0 && <div className="text-[10px] text-slate-500">{r.legacy?.state === 'LINKED' ? 'receipts' : 'lots'}: {r.mat
src/app/(ops)/accounts/jw-orders/page.tsx:134:        <p className="mt-2 text-xs text-slate-500">Gain = (galvanised kg billed − black kg sent for the order to that galvaniser in the {d.settings.wind
src/app/(ops)/accounts/mapping/page.tsx:49:        sub={`Opening cost as on ${oc.asOn} for every open order (app cost items before that date: indent → PO → inward, galvanising lots, contractor wor
src/app/(ops)/accounts/statutory-checks/page.tsx:242:              <Td>{r.kind === 'GALV_LOT' ? 'Galvanising lot' : r.kind === 'ZINC' ? 'Zinc issued' : 'Job work'}</Td>
src/app/(ops)/admin/test-params/page.tsx:3:import { paramMaster } from '@/modules/qa/server/labLots';
src/app/(ops)/dispatch/unbilled/page.tsx:49:        sub={`Every lot that left the factory (app dispatches and challans, gate sheet OUT, Tally delivery notes / job-work OUT) is checked against a Tally 
src/app/(ops)/dispatch/unbilled/page.tsx:55:          Checked from {dmy(d.tallyFrom)} (first Tally sales voucher loaded); {d.beforeTally.toLocaleString('en-IN')} OUT(s) before that date are not checke
src/app/(ops)/dispatch/unbilled/page.tsx:59:        <Kpi label="Unbilled lots" value={d.tallyFrom ? sum.lots : '–'} sub={d.tallyFrom ? `${(sum.kg / 1000).toFixed(1)} MT${money ? ` · ₹${rs(sum.val
src/app/(ops)/dispatch/unbilled/page.tsx:62:        <Kpi label="Billed / returned / marked" value={d.rows.length - sum.lots} sub={sum.autoNew ? `${sum.autoNew} matched by the rules, recorded on the ne
src/app/(ops)/dispatch/unbilled/page.tsx:67:        title={`${VIEW_LABEL[v]} – ${rows.length} lot(s)`}
src/app/(ops)/factory/galvanising/challans/page.tsx:7:import { inZincReview, lotZinc, zincSlabs } from '@/modules/stores/server/zincNorms';
src/app/(ops)/factory/galvanising/challans/page.tsx:14:import { ensureGalvLotNos, galvFlags, lotNoMap } from '@/modules/tmpl/server/galv';
src/app/(ops)/factory/galvanising/challans/page.tsx:25:// Galvanising challan details (Puja 01-12-2026, spec 7B) – extends /factory/galvanising (lots & zinc):
src/app/(ops)/factory/galvanising/challans/page.tsx:44:  // Zinc to send (user 04-12-2026): approved galvaniser norm on the dispatch date (kept on the lot once saved).
src/app/(ops)/factory/galvanising/challans/page.tsx:45:  const lz = c.direction === 'OUT' ? await lotZinc(c.id).catch(() => null) : null;
src/app/(ops)/factory/galvanising/challans/page.tsx:47:  // Template partials (FAC-01): lot G-nn, zinc vs norm > tolerance in red, pick-up band, own trips / day, marker dot.
src/app/(ops)/factory/galvanising/challans/page.tsx:54:      <TemplateHeader screen="FAC-01" title={`${c.direction === 'OUT' ? `Galvanising out – lot ${f.lotNo ?? '(not numbered)'} · challan` : 'Ga
src/app/(ops)/factory/galvanising/challans/page.tsx:75:      {/* QAP checks at the point of work: OUT challan = fab lot (fabrication lines), IN = galv lot (galvanizing inspection). */}
src/app/(ops)/factory/galvanising/challans/page.tsx:80:        lots={[{ lotType: c.direction === 'OUT' ? 'FAB_LOT' : 'GALV_LOT', id: c.id }]}
src/app/(ops)/factory/galvanising/challans/page.tsx:81:        title={c.direction === 'OUT' ? `QAP checks – fabrication, fab lot ${c.challanNo}` : `QAP checks – galvanizing inspection, GI lot ${c.
src/app/(ops)/factory/galvanising/challans/page.tsx:86:        {lz && <Tile label="Zinc required (approved norm)" value={kg(lz.zincKg)} href="#zinc-lines" sub={lz.warning ?? (lz.fromSnapshot ? 'norm v
src/app/(ops)/factory/galvanising/challans/page.tsx:87:        {lz && <Tile label="Zinc lying with galvaniser (unadjusted)" value={kg(lz.withGalvaniser.lyingKg)} sub={lz.withGalvaniser.dueKg ? `${kg(l
src/app/(ops)/factory/galvanising/challans/page.tsx:115:        <Card id="zinc-lines" title={`Zinc to send – ${lz.galvaniser ?? 'galvaniser'} · lot ${c.challanNo}`}>
src/app/(ops)/factory/galvanising/challans/page.tsx:121:            {!lz.lines.length && <tr><td className={td} colSpan={6}>No items on this lot yet.</td></tr>}
src/app/(ops)/factory/galvanising/challans/page.tsx:137:        <Card title="Zinc review – sent vs actual pick-up against the norm (per lot)">
src/app/(ops)/factory/galvanising/challans/page.tsx:138:          <Table head={['OUT lot', 'Galvaniser', 'Black kg', 'Galv kg', 'Pick-up %', 'Norm %', 'Zinc required kg', 'Zinc sent kg']} min={700}>
src/app/(ops)/factory/galvanising/challans/page.tsx:201:              <Link href="/factory/galvanising/receive" className="font-semibold text-blue-700 underline">Step-by-step receive (lot → type →
src/app/(ops)/factory/galvanising/challans/page.tsx:261:  await ensureGalvLotNos();
src/app/(ops)/factory/galvanising/challans/page.tsx:263:  const lots = await lotNoMap(rows.map((r) => r.id));
src/app/(ops)/factory/galvanising/challans/page.tsx:267:      <TemplateHeader screen="FAC-01" title="Galvanising out / in – challans" sub="Out: lot from items cleared at 4.1, zinc on the same challa
src/app/(ops)/factory/galvanising/challans/page.tsx:269:        <Link href="/factory/galvanising" className="text-blue-700 underline">← lots &amp; zinc</Link>
src/app/(ops)/factory/galvanising/challans/page.tsx:282:          { key: 'OUT', label: 'Out (lots)', tone: 'info' },
src/app/(ops)/factory/galvanising/challans/page.tsx:289:          { key: 'challan', label: 'Lot / challan' },
src/app/(ops)/factory/galvanising/challans/page.tsx:304:            challan: `${lots.get(r.id) ? `${lots.get(r.id)} · ` : ''}${r.challanNo}`,
src/app/(ops)/factory/galvanising/challans/page.tsx:318:                {lots.get(r.id) ? <span className="mr-1 rounded bg-blue-50 px-1 text-blue-900">{lots.get(r.id)}</span> : null}
src/app/(ops)/factory/galvanising/challans/page.tsx:396:        <p className="mt-1 text-xs text-slate-500">A new or changed slab is pending until an Admin approves it; Galvanising OUT uses the latest 
src/app/(ops)/factory/galvanising/page.tsx:9:import { ensureGalvLotNos } from '@/modules/tmpl/server/galv';
src/app/(ops)/factory/galvanising/page.tsx:11:export const metadata = { title: 'Galvanising lots & zinc · Ceebuild' };
src/app/(ops)/factory/galvanising/page.tsx:15:  // Lot G-nn series (template FAC-01): OUT challans from the settings date get their lot no. here.
src/app/(ops)/factory/galvanising/page.tsx:16:  await ensureGalvLotNos();
src/app/(ops)/factory/galvanising/page.tsx:17:  const lotNos = Object.fromEntries((await prisma.galvLotNo.findMany({ select: { challanId: true, lotNo: true } })).map((r) => [r.challanId, r.lotNo]));
src/app/(ops)/factory/galvanising/page.tsx:26:      <GalvLotsPage role={role} lotNos={lotNos} />
src/app/(ops)/factory/galvanising/receive/page.tsx:6:import { drillData, drillLots } from '@/modules/stores/server/galvDrill';
src/app/(ops)/factory/galvanising/receive/page.tsx:15:// 1 lot + IN challan -> 2 type -> size -> length pcs -> 3 weigh (pick-up band / zinc vs norm) -> 4 accept / short / reject.
src/app/(ops)/factory/galvanising/receive/page.tsx:27:        <Link href="/factory/galvanising/receive" className="text-sm text-blue-700 underline">← pick another lot</Link>
src/app/(ops)/factory/galvanising/receive/page.tsx:32:  const lots = await drillLots(sp.q ?? '');
src/app/(ops)/factory/galvanising/receive/page.tsx:35:      <TemplateHeader screen="FAC-01" title="Galvanising receive – step by step" sub="Step 1 of 4: pick the lot and the galvaniser's IN challan"
src/app/(ops)/factory/galvanising/receive/page.tsx:37:        <Link href="/factory/galvanising" className="text-blue-700 underline">← lots &amp; zinc</Link>
src/app/(ops)/factory/galvanising/receive/page.tsx:44:      {!lots.length && <p className="rounded bg-slate-50 p-3 text-sm text-slate-600">No open lot – every piece sent has come back.</p>}
src/app/(ops)/factory/galvanising/receive/page.tsx:46:        {lots.map((l) => (
src/app/(ops)/factory/galvanising/receive/page.tsx:49:              <span className="rounded bg-blue-50 px-2 py-0.5 text-base font-bold text-blue-900">{l.lotNo ?? 'No lot no.'}</span>
src/app/(ops)/factory/job-worker-stock/page.tsx:4:import { galvOverview } from '@/modules/registers/server/galvLots';
src/app/(ops)/factory/job-worker-stock/page.tsx:59:            <thead><tr>{['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'GI received kg', 'Black due kg', 'Zinc required kg', 'Zi
src/app/(ops)/factory/job-worker-stock/page.tsx:63:                  <td className={ds.td}>{b.party}</td><td className={ds.td}>{b.lots} ({b.openLots})</td><td className={ds.td}>{kg(b.blackSentKg)}</td
src/app/(ops)/factory/job-worker-stock/page.tsx:70:          <p className="text-xs text-slate-500">From Galvanising OUT / IN challans linked on <Link className="text-blue-700 underline" href="/executi
src/app/(ops)/factory/job-worker-stock/page.tsx:72:      ) : <p className="text-sm text-red-700">Galvanising lots could not be read.</p>}
src/app/(ops)/factory/lot-test-manual/page.tsx:4:export const metadata = { title: 'Lot Test Manual · Ceebuild' };
src/app/(ops)/factory/production/page.tsx:34:        <p className="text-xs text-slate-500">Pick an order to record its QAP fabrication checks (per piece / joint / fab lot).</p>
src/app/(ops)/factory/rm-inward/page.tsx:50:      <Tabs base="/factory/rm-inward" active={tab} tabs={[['entry', 'Inward entry'], ['receipts', 'Receipts & notes'], ['reviews', 'Puja decides (lots)'], [
src/app/(ops)/factory/rm-inward/page.tsx:109:          <p className="text-xs text-slate-600">Heat no.: type it from the TC, or upload the TC on Mill TCs – the heat nos are read from it (AI, cached p
src/app/(ops)/factory/rm-inward/page.tsx:175:        { key: 'PUJA', label: 'Lots – Puja decides', tone: 'due' },
src/app/(ops)/factory/rm-inward/page.tsx:187:        { key: 'lots', label: 'Section × length × pcs' },
src/app/(ops)/factory/rm-inward/page.tsx:198:        const kg = r.lots.reduce((t, l) => t + (l.wtKg === null ? 0 : Number(l.wtKg)), 0);
src/app/(ops)/factory/rm-inward/page.tsx:199:        const puja = r.lots.some((l) => l.state.pendingPuja);
src/app/(ops)/factory/rm-inward/page.tsx:201:        const noHeat = r.lots.some((l) => !l.heatNo);
src/app/(ops)/factory/rm-inward/page.tsx:212:            lots: r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`).join('; '),
src/app/(ops)/factory/rm-inward/page.tsx:214:            heat: [...new Set(r.lots.map((l) => l.heatNo).filter(Boolean))].join(', '),
src/app/(ops)/factory/rm-inward/page.tsx:225:            lots: (
src/app/(ops)/factory/rm-inward/page.tsx:227:                {r.lots.map((l) => (
src/app/(ops)/factory/rm-inward/page.tsx:243:                lots={r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => ({ lotType: 'RM_LOT' as const, id: l.id }))}
src/app/(ops)/factory/rm-inward/page.tsx:250:                {[...new Set(r.lots.map((l) => l.heatNo).filter(Boolean))].join(', ') || '–'}
src/app/(ops)/factory/rm-inward/page.tsx:295:      exportName="rm-lots-puja-decides"
src/app/(ops)/factory/rm-inward/page.tsx:296:      empty="No lot is waiting for Puja."
src/app/(ops)/factory/rm-inward/page.tsx:299:        { key: 'lot', label: 'Lot' },
src/app/(ops)/factory/rm-inward/page.tsx:307:          receipt: [r.lot?.receipt.receiptNo, r.lot?.receipt.supplier, r.lot?.receipt.order.poNumber].filter(Boolean).join(' · '),
src/app/(ops)/factory/rm-inward/page.tsx:308:          lot: r.lot ? `${r.lot.sectionLabel ?? r.lot.sectionKey} – ordered ${r.lot.orderedLengthMm}, measured ${r.lot.measuredLengthMm} mm × ${r.lot.no
src/app/(ops)/factory/rm-inward/page.tsx:311:        cells: { receipt: <>{r.lot?.receipt.receiptNo}<div className="text-xs text-slate-500">{r.lot?.receipt.supplier} · {r.lot?.receipt.order.poNumber}<
src/app/(ops)/factory/rm-inward/page.tsx:315:            <input type="hidden" name="lotId" value={r.lotId} />
src/app/(ops)/factory/rm-inward/page.tsx:317:            <button name="decision" value="REJECT" className="h-8 rounded bg-red-600 px-3 text-sm font-semibold text-white">Reject whole lot</button>
src/app/(ops)/factory/scrap/page.tsx:89:            <label className="text-sm"><input type="checkbox" name="squareConfirm" /> No square bar pieces in this lot</label>
src/app/(ops)/factory/stock/page.tsx:105:            noun={['lot', 'lots']}
src/app/(ops)/factory/stock/page.tsx:125:            {tr(lang, 'Total', 'कुल')}: {tot.kg.toLocaleString('en-IN', { maximumFractionDigits: 1 })} kg · {tot.pcs.toLocaleString('en-IN')} {tr(lang, 
src/app/(ops)/factory/stock/page.tsx:126:            {list.length > 300 ? <span className="muted" style={{ fontWeight: 400 }}> · {tr(lang, 'first 300 lots listed', 'पहले 300 लॉट')}</spa
src/app/(ops)/factory/stores/page.tsx:250:          <input name="lotNo" placeholder="Lot / heat" className={`${field} w-28`} />
src/app/(ops)/factory/stores/page.tsx:326:          fastener: [m.fastenerSize, m.fastenerGrade, m.lotNo].filter(Boolean).join(' · '),
src/app/(ops)/finance/ready-stock/page.tsx:31:        {r.provisional && <div className="rounded bg-amber-50 p-2 text-sm text-amber-900"><b>{PROVISIONAL_NOTE}.</b> Start {r.start.split('-').reverse().j
src/app/(ops)/finance/review/order/page.tsx:14:// no. / challan, or lot-wise: the month's cost over the lots that went out). Read-only – same figures as Management Review.
src/app/(ops)/finance/review/order/page.tsx:151:            <span className={ds.muted}>Direct</span> <b className="tabular-nums">₹{rs(directSum)}</b> · <span className={ds.muted}>Lot-wise</span> <b
src/app/(ops)/finance/review/order/page.tsx:164:          filter={show === 'SALE' ? 'sales reaching this order' : show === 'COST' ? 'cost lines (direct + lot-wise)' : show === 'DIRECT' ? 'cost tied by
src/app/(ops)/finance/review/order/page.tsx:188:              <Pill tone={l.how === 'DIRECT' ? 'blue' : 'amber'}>{l.how === 'DIRECT' ? 'Direct' : 'Lot-wise'}</Pill> <span className={ds.muted}>{l.basis
src/app/(ops)/finance/review/order/page.tsx:199:        Direct = tied by our PO no. on the Tally purchase (split by that PO&apos;s indent kg), by the GI challan on the job-work bill (split by challan 
src/app/(ops)/finance/review/order/page.tsx:200:        consumables, labour, steel without our PO no.) over the orders whose lots went out that month, by kg; a month with no lot out is carried to the 
src/app/(ops)/finance/review/page.tsx:16:// rest lot-wise by the month the order's lot went out). Read-only.
src/app/(ops)/finance/review/page.tsx:120:          <span className="text-xs text-slate-600">{rows.length} order(s). Direct % = cost tied by our PO no. / challan; the rest is lot-wise (the month&apos;
src/app/(ops)/finance/review/page.tsx:146:            <b>Carried forward</b> (cost of a month with no lot out goes to the next month with output): {r.carried.map((c) => `${c.from} → ${c.to} ₹${lak
src/app/(ops)/home/page.tsx:181:              Same figure as Factory › Stock &quot;All stock&quot;: store bars and offcuts, received steel on orders not yet cut, cut pieces, pieces in process / read
src/app/(ops)/home/page.tsx:270:            value={unb?.summary ? `${unb.summary.lots} lots` : '–'}
src/app/(ops)/home/page.tsx:276:                Every lot that left the factory without a Tally sales invoice (within the invoice window) or a return / job-work receipt (within the return window), sam
src/app/(ops)/inspection/page.tsx:8:import { labLots, qapMillTcFlags, type LotView } from '@/modules/qa/server/labLots';
src/app/(ops)/inspection/page.tsx:46:    labLots('CHEM').catch(() => null),
src/app/(ops)/inspection/page.tsx:47:    labLots('MECH').catch(() => null),
src/app/(ops)/inspection/page.tsx:52:  const pendingTests = (t: typeof chem) => (t ? t.lots.filter((l) => l.status !== 'PASS').length : 0);
src/app/(ops)/inspection/page.tsx:70:  const pending: Record<View, string> = { offer: 'orders ready', tc: 'to annex', qap: 'on file', report: 'calls open', log: 'call lines', chem: 'lots open / failed
src/app/(ops)/inspection/page.tsx:108:          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'The offer is the call letter to the client with Annexure A and the Internal TC annex
src/app/(ops)/inspection/page.tsx:182:        // User 05-12-2026: weekly production lots per order + section; tabs Open lots | Mark-wise pending | Test results | Failed / NCR.
src/app/(ops)/inspection/page.tsx:186:        const srcOf = (l: LotView) => (l.samples.some((x) => x.source === 'LAB') ? 'LAB' : l.samples.some((x) => x.source === 'MILL') ? 'MILL' : 'NONE');
src/app/(ops)/inspection/page.tsx:187:        const flt = (l: LotView) => (!f.order || String(l.orderId) === f.order) && (!f.section || l.sectionKey === f.section) && (!f.week || `${l.year}-W${String(
src/app/(ops)/inspection/page.tsx:188:        const all = tests.lots.filter(flt);
src/app/(ops)/inspection/page.tsx:193:        const lotHead = (l: LotView) => (
src/app/(ops)/inspection/page.tsx:195:            <b>{l.lotNo}</b> · {l.poNumber} · {l.sectionLabel} · {l.current ? <Chip s="amber">{tr(lang, `Current lot – as on ${dmy(tests.today)}`, 'चाल
src/app/(ops)/inspection/page.tsx:200:          <Card icon="qc" title={`${tr(lang, kind === 'CHEM' ? 'Chemical tests' : 'Mechanical tests', kind === 'CHEM' ? 'केमिकल टेस्ट' : '�
src/app/(ops)/inspection/page.tsx:207:            {!tests.setUp && <p className="small" style={{ color: 'var(--bad)' }}>{tr(lang, 'Lab tests are not set up on the server yet (migration 20261205120000_
src/app/(ops)/inspection/page.tsx:209:              <Link aria-selected={t === 'open'} href={q({ t: 'open' })}>{tr(lang, 'Open lots', 'खुले लॉट')} ({open.length})</Link>
src/app/(ops)/inspection/page.tsx:218:              <select name="order" defaultValue={f.order} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All orders', 'सभी ऑर�
src/app/(ops)/inspection/page.tsx:219:              <select name="section" defaultValue={f.section} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All sections', 'सभी �
src/app/(ops)/inspection/page.tsx:220:              <select name="week" defaultValue={f.week} className="h-9 rounded border px-2 text-sm"><option value="">{tr(lang, 'All weeks', 'सभी सप्�
src/app/(ops)/inspection/page.tsx:229:                  <details key={l.lotNo} className="rounded-lg border p-2">
src/app/(ops)/inspection/page.tsx:235:                        <input type="hidden" name="lotNo" value={l.lotNo} />
src/app/(ops)/inspection/page.tsx:254:                {!open.length && <p className="small muted">{tr(lang, 'No open lot.', 'कोई खुला लॉट नहीं।')}</p>}
src/app/(ops)/inspection/page.tsx:260:                head={[tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Mark', 'मार्क'), tr(lang, 'Section', 'सेक्शन'), tr(lang, 'Lot', 'ल�
src/app/(ops)/inspection/page.tsx:261:                rows={all.filter((l) => l.status !== 'PASS').flatMap((l) => l.marks.map((m) => [l.poNumber, m.markNo, l.sectionLabel, l.lotNo, m.pcs, m.kg !== nul
src/app/(ops)/inspection/page.tsx:268:                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Sample', 'सैंपल'), tr(lang, 'Heat', 'हीट'), tr(lang, 'Values', 'वैल्यू'
src/app/(ops)/inspection/page.tsx:270:                  <span key="l"><b>{l.lotNo}</b><div className="small muted">{l.poNumber} · {l.sectionLabel}</div></span>,
src/app/(ops)/inspection/page.tsx:284:                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Heat(s)', 'हीट'), tr(lang, 'Why', 'क्यों'), tr(lang, 'Status', 'स्थिति'
src/app/(ops)/inspection/page.tsx:286:                empty={tr(lang, 'Every lot has a confirmed mill TC for its own heat.', 'हर लॉट का मिल TC है।')}
src/app/(ops)/inspection/page.tsx:292:                head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Order', 'ऑर्डर'), tr(lang, 'Failed sample', 'फेल सैंपल'), 'NCR', '']}
src/app/(ops)/inspection/page.tsx:300:                empty={tr(lang, 'No failed lot.', 'कोई फेल लॉट नहीं।')}
src/app/(ops)/inspection/page.tsx:303:            <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Lots close every Monday 00:00 (ISO week) per order + section; the running week is 
src/app/(ops)/orders/[id]/page.tsx:32:  const expected = completion?.lots.map((l) => l.forecast).filter(Boolean).sort().at(-1) ?? null;
src/app/(ops)/plan/page.tsx:137:          {t.awaiting41 > 0 && <TodoRow s="amber" avatar="4.1" avatarBg="var(--warn)" title={`${t.awaiting41} lot(s) waiting release 4.1`} href="/factory/qc" button={tr
src/app/(ops)/plan/page.tsx:172:        <Mod href="/factory/lot-test-manual" icon="qc">{tr(lang, 'Lot test manual', 'टेस्ट मैनुअल')}</Mod>
src/app/(ops)/planning/register/page.tsx:27:              {['PO / planning ref', 'Client', 'State', 'App order', 'Lots', 'Lines', 'Required MT', 'To be confirmed', 'Qty split unclear', 'kg/m differs f
src/app/(ops)/planning/register/page.tsx:43:                <td className="px-2 py-1 text-right">{r.lots}</td>
src/app/(ops)/production/daily/map/page.tsx:4:import { listAddlLots } from '@/modules/production/server/addlSupply';
src/app/(ops)/production/daily/map/page.tsx:10:  const lots = await listAddlLots(null);
src/app/(ops)/production/daily/map/page.tsx:13:      {/* R93 additional-supply lots (short supply from a wrong indent): on the original order, pieces done of pieces short. */}
src/app/(ops)/production/daily/map/page.tsx:14:      {lots && lots.length > 0 && (
src/app/(ops)/production/daily/map/page.tsx:16:          <h2 className="mb-1 font-semibold">Additional-supply lots (short supply)</h2>
src/app/(ops)/production/daily/map/page.tsx:18:            <thead><tr className="text-left text-slate-500"><th className="p-1">Lot</th><th className="p-1">Order</th><th className="p-1">Invoice</th><th
src/app/(ops)/production/daily/map/page.tsx:20:              {lots.map((l) => (
src/app/(ops)/production/daily/map/page.tsx:22:                  <td className="p-1 font-medium">{l.lotNo}</td>
src/app/(ops)/purchase/home/page.tsx:84:          info={<>Steel required on the RM indents of live orders, Issued + Draft (Puja 06-12-2026). Ordered includes POs placed by mail; received = lots not re
src/app/(ops)/purchase/home/page.tsx:133:            head={['Receipt', 'Date', 'Supplier', 'Order', 'Draft indent', 'Lots', 'Kg', 'State', '']}
src/app/(ops)/purchase/home/page.tsx:134:            rows={draftRcpts.map((r) => [r.receiptNo, r.date, r.supplier ?? '–', <Lnk key="o" href={`/orders/${r.orderId}?tab=indent`}>{r.poNumber}</Lnk>, r.
src/app/(ops)/purchase/page.tsx:57:  const byOrder = new Map<string, { orderId: number | null; kg: number; lots: number }>();
src/app/(ops)/purchase/page.tsx:60:    const cur = byOrder.get(k) ?? { orderId: r.orderId, kg: 0, lots: 0 };
src/app/(ops)/purchase/page.tsx:61:    byOrder.set(k, { orderId: cur.orderId, kg: cur.kg + r.kg, lots: cur.lots + 1 });
src/app/(ops)/purchase/page.tsx:69:        <span className="small">{rs.reduce((t, r) => t + r.pcs, 0).toLocaleString('en-IN')} {tr(lang, 'pcs', 'पीस')} · {rs.length} {tr(lang, 'lots', 'लॉ�
src/app/(ops)/purchase/page.tsx:85:      {held.length > 0 && <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'On hold, not in Free', 'होल्ड, फ्री में नह�
src/app/(ops)/purchase/page.tsx:106:        head={[tr(lang, 'Order (profit centre)', 'ऑर्डर'), 'kg', tr(lang, 'Lots', 'लॉट')]}
src/app/(ops)/purchase/page.tsx:107:        rows={[...byOrder].sort((a, b) => b[1].kg - a[1].kg).map(([k, o]) => [o.orderId ? <Lnk key="o" href={`/orders/${o.orderId}`}>{k}</Lnk> : <b key="o">{k}</b>,
src/app/(ops)/purchase/page.tsx:110:      {!prod && <p className="src-note">Value of each lot at its own PO rate (rule 45) is not traced yet: {sum?.valuation ?? 'valuation basis not loaded'}.</p>}
src/app/(ops)/quality/page.tsx:20:/** Quality (App Preview): tiles, the quality path, order-wise checks, RM lots by heat / TC route, NCRs, instruments. */
src/app/(ops)/quality/page.tsx:43:    ['Dispatch clearance (DCC)', 'डिस्पैच क्लियरेंस', 'Only lots with MC go on a DI; hold point 7.1 blocks dispatch and invoice', '/ex
src/app/(ops)/quality/page.tsx:86:        <Card title={tr(lang, 'RM lots · heat and TC route', 'RM लॉट · हीट और TC')} right={<RuleTag n={35} />}>
src/app/(ops)/quality/page.tsx:88:            head={[tr(lang, 'Lot', 'लॉट'), tr(lang, 'Heat', 'हीट'), 'TC', tr(lang, 'Grade', 'ग्रेड'), tr(lang, 'Chem.', 'केमिकल'), t
src/app/(ops)/quality/page.tsx:89:            rows={(qc?.lots ?? []).slice(0, 25).map((l) => [<Lnk key="l" href={`/orders/${l.orderId}?tab=receipt`}>{l.poNumber} · {l.lot}</Lnk>, l.heatNo ?? <Chip ke
src/app/(ops)/quality/page.tsx:90:            empty="No RM lots with a TC yet."
src/app/(ops)/quality/page.tsx:115:          <Mod href="/factory/lot-test-manual" icon="qc">{tr(lang, 'Lot test manual + lab basics', 'लॉट टेस्ट मैनुअल')}</Mod>
src/app/(ops)/quality/tc/page.tsx:24:  const reviewer = can(role, 'lot.decide');
src/app/(ops)/quality/tc/page.tsx:48:            Client ITC {itc.allowed ? 'allowed' : `not allowed – ${itc.reason}`} ({itc.heats} heat(s), {itc.lots} lot(s))
src/app/(ops)/quality/tc/page.tsx:55:          <div className="mb-2 text-xs text-slate-600">Lots: {r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}${l.heatNo ?
src/app/(ops)/quality/tc/page.tsx:80:                <Table head={['Heat', 'Grade', ...CHEM.map((c) => `${c} %`), 'YS', 'UTS', 'EL %', 'Lot', 'Internal flags', '']} min={1200}>
src/app/(ops)/quality/tc/page.tsx:93:                          <select form={fid} name="lotId" defaultValue={h.lotId ?? ''} className={field}>
src/app/(ops)/quality/tc/page.tsx:95:                            {r.lots.map((l) => <option key={l.id} value={l.id}>{l.sectionLabel ?? l.sectionKey} {l.measuredLengthMm}</option>)}
src/app/(ops)/receive/page.tsx:131:  const checkRows = recent.flatMap((r) => r.lots.map((l) => ({ r, l, st: lengthVsTolerance(l.orderedLengthMm, l.measuredLengthMm, tol) })));
src/app/(ops)/receive/page.tsx:900:          <p className="small muted" style={{ margin: '8px 0 0' }}>{tr(lang, 'Flow: BOM (validated = 100, draft = 50) → Indent (issued ÷ indented kg) → Material
src/app/(ops)/receive/page.tsx:1014:            rows={recent.slice(0, 20).flatMap((r) => r.lots.map((l) => [
src/app/(ops)/receive/page.tsx:1035:                        <input type="hidden" name="lotId" value={l.id} />
src/app/(ops)/receive/page.tsx:1072:            rows={tcPending.map((r) => [r.receiptNo, r.date ?? '–', r.supplier ?? '–', r.lots])}
src/app/(ops)/receive/page.tsx:1129:              r.lots.map((l) => `${l.sectionLabel ?? l.sectionKey} × ${l.measuredLengthMm} × ${l.nos}`).join('; '),
src/app/(ops)/receive/page.tsx:1141:                      <p className="small muted" style={{ margin: '4px 0 0', maxWidth: 360 }}>{tr(lang, 'Removes this receipt only, with its lots (stock + indent ma
src/app/(ops)/review/page.tsx:80:          head={['Order', 'Lot', 'Progress', 'Due', 'Forecast', 'Status']}
src/app/(ops)/review/page.tsx:83:            r.lot,
src/app/(ops)/rules/page.tsx:10: * built, or what is still pending (Puja 06-12-2026: "rule book shows a lot of incomplete and pending stuff – update").
src/app/(ops)/stores/traceability/page.tsx:16:// counts the lot, full stock-take screen.
src/app/(ops)/stores/traceability/page.tsx:71:                  <input type="hidden" name="lotId" value={r.id} />
src/app/actions/accounts.ts:88:  'unbilled.run': { cap: 'accounts.edit', run: async (_f, u) => { const r = await runUnbilledAutoLink(u); return `Unbilled dispatch check run – ${r.linked} lot(s) link
src/app/actions/entryDelete.ts:8:// Entry-level delete with Admin approval (Puja 07-12-2026): stores entries (store stock rows, RM inward lots) and
src/app/actions/galvDrill.ts:7:// Galvanising receive drill (FAC-01, 03-12-2026 r4): one post per lot + IN challan; edits = galv.edit (shop floor).
src/app/actions/galvLots.ts:7:import { addLotLink, addZincIssue, deleteLotLink, deleteZincIssue, galvOverview, proposeLotSplit, setLotZincPct } from '@/modules/registers/server/galvLots';
src/app/actions/galvLots.ts:9:// Galvanising lots + zinc issued (Puja / Satya 01-12-2026). View: registers.view (rates with money.view);
src/app/actions/galvLots.ts:33:  return write((user) => setLotZincPct(toId(outId, 'lot'), pct, user), { roles: rolesWith('galv.edit') });
src/app/actions/rm.ts:14:  listLots,
src/app/actions/rm.ts:20:  updateLot,
src/app/actions/rm.ts:90:    return rows.map((r) => ({ ...r, lots: r.lots.map((l) => ({ ...l, debitAmount: null })) }));
src/app/actions/rm.ts:128:/** Lot accept / reject / debit note: office decision (Production enters lots and can only request it). */
src/app/actions/rm.ts:129:export async function updateLotAction(lotId: unknown, input: unknown) {
src/app/actions/rm.ts:131:    const r = await updateLot(toId(lotId, 'lot'), obj(input), user);
src/app/actions/rm.ts:134:  }, { roles: rolesWith('lot.decide') });
src/app/actions/rm.ts:148:// ---- lot allocation to orders + lot decisions (Puja 06-12-2026)
src/app/actions/rm.ts:149:/** Re-allocate modal data: the lot, its shares and the orders it can go to. */
src/app/actions/rm.ts:150:export async function lotAllocationOptionsAction(lotId: unknown) {
src/app/actions/rm.ts:151:  const { lotAllocationOptions } = await import('@/modules/rm/server/lotAllocations');
src/app/actions/rm.ts:152:  return read(() => lotAllocationOptions(toId(lotId, 'lot')));
src/app/actions/rm.ts:154:/** Bars per order + Free (total = lot bars) with a reason: Admin / Factory. MANUAL rows, kept by the auto allocation. */
src/app/actions/rm.ts:155:export async function reallocateLotAction(lotId: unknown, shares: unknown, reason: unknown) {
src/app/actions/rm.ts:156:  const { reallocateLot } = await import('@/modules/rm/server/lotAllocations');
src/app/actions/rm.ts:158:  return write((user) => reallocateLot(toId(lotId, 'lot'), list, reason, user), { roles: ['Admin', 'Production'] });
src/app/actions/rm.ts:161:export async function resetLotAllocationAction(lotId: unknown, reason: unknown) {
src/app/actions/rm.ts:162:  const { resetLotAllocation } = await import('@/modules/rm/server/lotAllocations');
src/app/actions/rm.ts:163:  return write((user) => resetLotAllocation(toId(lotId, 'lot'), reason, user), { roles: ['Admin', 'Production'] });
src/app/actions/rm.ts:167: * remark. Stored as an override, then the lots are re-mapped, re-allocated and reserved. Admin only.
src/app/actions/rm.ts:169:export async function decideLotAction(lotId: unknown, decision: unknown, remark: unknown) {
src/app/actions/rm.ts:170:  const { decideLot } = await import('@/modules/rm/server/lotDecisions');
src/app/actions/rm.ts:171:  return write((user) => decideLot(toId(lotId, 'lot'), decision, remark, user), { roles: ADMIN_ROLES });
src/app/actions/rm.ts:173:/** Lots waiting for a decision: Pending mapping, on hold for the vendor's reply, over / short with no decision. */
src/app/actions/rm.ts:175:  const { pendingLotFlags } = await import('@/modules/rm/server/lotDecisions');
src/app/actions/rm.ts:176:  return read(() => pendingLotFlags());
src/app/actions/rm.ts:180:  return read(() => listLots(cleanQuery(query)));
src/app/actions/stores.ts:90:/** Edit a received lot from "Entries done" (user 05-12-2026): length, pcs, actual kg, heat no – logged with the editor. */
src/app/actions/stores.ts:93:    const { editReceiptLot } = await import('@/modules/rm/server/receipts');
src/app/actions/stores.ts:94:    const r = await editReceiptLot(id(i.lotId), i, u);
src/app/actions/stores.ts:131:      await raiseNcr(line.orderId, { lotType: 'ORDER', markNo: line.markNo, stage: String(i.operation ?? '').slice(0, 40), defect: `Stage sample check NOT OK on card ${li
src/app/actions/stores.ts:234:    await decideLotReview(id(i.lotId), d, String(i.remark ?? '').trim() || null, u);
src/app/actions/stores.ts:235:    return `Lot ${d === 'ACCEPT' ? 'accepted' : 'rejected'} (Puja).`;
src/app/actions/stores.ts:266:    return `${r.heats} heat(s) read${r.cached ? " (from cache – file not sent again)" : ""}${r.lotsFilled ? `; heat no. filled on ${r.lotsFilled} inward lot(s)` : ""}.`
src/app/actions/stores.ts:274:    // Zinc on the OUT lot (user 04-12-2026): keep the norm version used and flag short / excess beyond tolerance.
src/app/actions/stores.ts:277:    const z = await lotZinc(id(i.challanId)).catch(() => null);
src/app/actions/stores.ts:397:    await setStockGrade(id(i.lotId), i, u);
src/app/actions/stores.ts:493:    return `Receipt ${r.receiptNo} deleted (PO ${p.poNumber}): ${x.lots} lot(s) / ${x.bars} bar(s) out of stock and indent mapping, ${x.tcDocs} TC doc(s) / ${x.heats} hea
src/app/actions/stores.ts:511:// ---------------------------------------------------------------- lab tests on weekly production lots (05-12-2026)
src/app/actions/stores.ts:514:    const { saveLabSample } = await import('@/modules/qa/server/labLots');
src/app/actions/stores.ts:515:    return saveLabSample(i.kind === 'MECH' ? 'MECH' : 'CHEM', String(i.lotNo ?? ''), String(i.sampleNo ?? ''), i, u);
src/app/actions/stores.ts:520:    const { addParamRow } = await import('@/modules/qa/server/labLots');
src/app/actions/stores.ts:526:    const { decideParamRow } = await import('@/modules/qa/server/labLots');
src/app/actions/stores.ts:533:    const { readAllTcs } = await import('@/modules/qa/server/labLots');
src/app/actions/stores.ts:556:    const { setQapAcceptsMillTc } = await import('@/modules/qa/server/labLots');
src/app/actions/tmpl.ts:59:    return r.length ? `Heat no. filled from the TC: ${r.join('; ')}.` : 'No lot could be matched to a TC heat (fill it by hand or read the TC first).';
src/app/actions/vendors.ts:114:  return write((user) => setNoticeOutcome(toId(noticeId, 'notice'), obj(input), user), { roles: rolesWith('lot.decide') });
src/app/api/n8n/inspection-reply/route.ts:9: * Body: { callNo: "CCPL/0034/2026-27" | orderId + lot, scheduledDate?: "05-12-2026", inspector?: "...",
src/app/qa-form/[id]/page.tsx:3:import { LOT_TYPE_LABEL, STAGES, columnsFor, formDef, formNoFor, type QaLotType } from '@/lib/qa/forms';
src/app/qa-form/[id]/page.tsx:64:  let meta: { po: string; client: string; lot: string; date: string; reportNo: string; result: string; mark: string; by: string; remarks: string } = {
src/app/qa-form/[id]/page.tsx:65:    po: '', client: '', lot: '', date: '', reportNo: '', result: '', mark: '', by: '', remarks: '',
src/app/qa-form/[id]/page.tsx:75:    meta.lot = sp.lot ?? '';
src/app/qa-form/[id]/page.tsx:89:      lot: `${LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType}: ${r.lotLabel ?? ''}`,
src/app/qa-form/[id]/page.tsx:114:            <td className={cell}><b>Lot</b></td>
src/app/qa-form/[id]/page.tsx:115:            <td className={cell}>{meta.lot}</td>
src/app/qc-print/page.tsx:9:import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
src/app/qc-print/page.tsx:18://   /qc-print?kind=fmt&code=F-02&order=<id>[&lotType=FAB_LOT&lotId=<id>][&blank=1]
src/app/qc-print/page.tsx:27:type Sp = { kind?: string; order?: string; code?: string; blank?: string; lotType?: string; lotId?: string };
src/app/qc-print/page.tsx:63:  // Lab results of the weekly lots (user 05-12-2026): Pass results only; untested lots = "Test pending" (not final).
src/app/qc-print/page.tsx:64:  const lab = kind === 'f13' ? null : await (await import('@/modules/qa/server/labLots')).itcLabFeed(orderId).catch(() => null);
src/app/qc-print/page.tsx:66:  const lots = kind === 'itr' ? data.lots : data.lots.filter((l) => l.status === 'Clear');
src/app/qc-print/page.tsx:79:              {['Test', 'Lot no.', 'Section', 'Heat', 'Marks (pcs)', 'Values', 'Test date', 'Tested by', 'Source'].map((h) => (
src/app/qc-print/page.tsx:88:                <td className={cell}>{r.lotNo}</td>
src/app/qc-print/page.tsx:105:              {['RM lot', 'Heat no.', 'TC route', 'Grade', 'Chemical %', 'Mechanical', 'Weight (actual kg/m vs std)', ...(kind === 'itr' ? ['Status (internal)'] : [])].ma
src/app/qc-print/page.tsx:111:            {lots.map((l) => (
src/app/qc-print/page.tsx:113:                <td className={cell}>{l.lot}</td>
src/app/qc-print/page.tsx:123:            {!lots.length && (
src/app/qc-print/page.tsx:125:                <td className={cell} colSpan={7}>No RM lot with test data.</td>
src/app/qc-print/page.tsx:135:              {['Item / lot', 'Check', 'Samples required', 'Checked', 'Pass', ...(kind === 'itr' ? ['NCR', 'Flag'] : [])].map((h) => (
src/app/qc-print/page.tsx:176:  const lotId = Number(sp.lotId) || null;
src/app/qc-print/page.tsx:177:  const lotType = sp.lotType && sp.lotType in LOT_TYPE_LABEL ? sp.lotType : null;
src/app/qc-print/page.tsx:178:  const d = await formatPrintData({ orderId: order?.id ?? null, code, lotType, lotId, blank });
src/app/qc-print/page.tsx:182:  const lotLabel = lotType ? `${LOT_TYPE_LABEL[lotType as QaLotType]}${lotId ? ` #${lotId}` : ''}` : blank ? '' : 'All lots';
src/app/qc-print/page.tsx:194:          <td className={cell}><b>Lot</b> {lotLabel}</td>
src/app/qc-print/page.tsx:250:    const cols = ['NCR no.', 'Date', 'QAP clause / stage', 'Lot / mark', 'Non-conformance', 'Disposition', 'Concession by', 'Root cause / corrective action', 'Closed'];
src/app/qc-print/page.tsx:264:                <td className={cell}>{n.lotLabel ?? ''}{n.markNo ? ` · ${n.markNo}` : ''}</td>
src/app/qc-print/page.tsx:299:                  <th className={`${cell} text-left`}>Lot / mark / ref.</th>
src/app/qc-print/page.tsx:315:                    <td className={cell}>{e.lotLabel}{e.markNo ? ` · ${e.markNo}` : ''}{e.subRef ? ` · ${e.subRef}` : ''}</td>
src/app/vendor-ack/[token]/page.tsx:66:        <p className="mt-1 text-xs text-slate-500">Rejection is per size lot in totality (never individual bars / pieces).</p>
src/components/hub/OrderJourney.tsx:16:  /** Latest forecast completion over the order's lots (cockpit forecast). */
src/components/hub/OrderJourney.tsx:53:        {!f.expected && <span className="small muted">Forecast needs the order's lots and output history.</span>}
src/lib/accounts/billMatch.ts:2://   Galvaniser bill: three-way match challan (black sent) / received (lot links: black returned, galv received) /
src/lib/accounts/billMatch.ts:30:  /** Contract zinc % (lot, else galvaniser contract / Costing Master). */
src/lib/accounts/billMatch.ts:34:  /** All pieces of the lots back (no further returns expected). */
src/lib/accounts/billMatch.ts:38:/** Pick-up variance and shortages of the galvanising lots behind a bill. */
src/lib/accounts/jwOrderMatch.ts:128:  // 2 Challan / DC no. -> our OUT challan (or the galvaniser's IN challan of the same lot) -> order.
src/lib/accounts/jwOrderMatch.ts:234:/** Weight-gain band for new lots from history: the middle 80 % of the per-bill gains of a galvaniser (P10..P90). */
src/lib/accounts/orderMapping.ts:3://     cut-off (indent -> PO -> inward RM, galvanising lots, contractor work, freight, inspection / packing,
src/lib/accounts/orderMapping.ts:16:  GALV: 'Galvanising lots',
src/lib/approvalRequests.ts:8:  LOT_DECISION: 'RM lot reject / accept above scrap limit',
src/lib/approvalRequests.ts:55:      if (!posInt(p.lotId)) return 'The RM lot is missing.';
src/lib/approvalRequests.ts:131:      return `${txt(p.lotLabel) || `Lot #${p.lotId}`}: ${txt(p.decision).replace('_', ' ').toLowerCase()}`;
src/lib/assistant/mentions.ts:7: *   @lot G-12             @G-12                 galvanising lot (G-nn series or OUT challan no.)
src/lib/assistant/mentions.ts:16:export const MENTION_KINDS = ['po', 'docket', 'mark', 'lot', 'vendor', 'card', 'indent'] as const;
src/lib/assistant/mentions.ts:32:  lot: 'lot',
src/lib/assistant/mentions.ts:33:  galv: 'lot',
src/lib/assistant/mentions.ts:42:export const MENTION_LABEL: Record<MentionKind, string> = { po: 'PO', docket: 'Docket', mark: 'Mark', lot: 'Galvanising lot', vendor: 'Vendor', card: 'Production card'
src/lib/assistant/mentions.ts:59:      kind = 'lot';
src/lib/assistant/questions.ts:193:    description: 'Open vendor notices (rejected / debit lots) and ERP indent lines past their required date with a balance.',
src/lib/auth/permissions.ts:77:  'receipt.edit': SHOP_FLOOR, // RM receipt: enter lots, re-plan on received RM
src/lib/auth/permissions.ts:82:  'packing.edit': SHOP_FLOOR, // packing / weight lists per inspection lot / DI / dispatch (Production can prepare them)
src/lib/auth/permissions.ts:93:  'lot.decide': EDITORS, // lot accept / reject / debit note (Production can only request)
src/lib/auth/permissions.ts:234:  'galv-lots': 'registers.view',
src/lib/cockpit/deliveryRisk.ts:5: *   committed date = the latest revised date told to the client for the lot (or the Full PO),
src/lib/cockpit/deliveryRisk.ts:10: * A lot is at risk when projected > committed; an order shows once, with its worst lot.
src/lib/cockpit/deliveryRisk.ts:20:  lot: string;
src/lib/cockpit/deliveryRisk.ts:30:  /** Worst lot of the order. */
src/lib/cockpit/deliveryRisk.ts:31:  lot: string;
src/lib/cockpit/deliveryRisk.ts:38:  /** Lots of this order that are late (>= 1). */
src/lib/cockpit/deliveryRisk.ts:39:  lateLots: number;
src/lib/cockpit/deliveryRisk.ts:43:  lots: RiskLotInput[],
src/lib/cockpit/deliveryRisk.ts:44:  toldFor: (orderId: number, lotKey: string) => string | null,
src/lib/cockpit/deliveryRisk.ts:49:  for (const l of lots) {
src/lib/cockpit/deliveryRisk.ts:60:      lot: l.lot,
src/lib/cockpit/deliveryRisk.ts:67:      lateLots: 1,
src/lib/cockpit/deliveryRisk.ts:71:    else if (row.daysLate > cur.daysLate) byOrder.set(l.orderId, { ...row, lateLots: cur.lateLots + 1 });
src/lib/cockpit/deliveryRisk.ts:72:    else cur.lateLots++;
src/lib/cockpit/forecast.ts:2: * Home cockpit (Puja 01-12-2026, msg 12): forecast completion date of an open order / delivery lot
src/lib/cockpit/forecast.ts:8: *   + galvanising turnaround         -> average of past lots (else the default days), galvanised orders only
src/lib/cockpit/forecast.ts:22:  /** Fallback galvanising turnaround (calendar days) when there are no past lots. */
src/lib/cockpit/forecast.ts:64:  /** Average galvanising turnaround of past lots (days); null = use the default. */
src/lib/cockpit/forecast.ts:153:    push('Galvanizing', addDays(cur, days), `${days} d turnaround${input.galvTurnaroundDays == null ? ' (default)' : ' (avg of past lots)'}`);
src/lib/cockpit/homeGroups.ts:10:  Decide: 'A choice is needed (scope, price, lot, rework, notice)',
src/lib/cockpit/integrations.ts:59: * lots holding a mark that is ready to offer (galvanised). Calibration is left out (company-wide, its
src/lib/cockpit/integrations.ts:63:  flags: { lotType: string; lotLabel: string; code: string; label: string; marks: string[] }[],
src/lib/cockpit/integrations.ts:65:): { count: number; lots: { lot: string; items: string[] }[] } {
src/lib/cockpit/integrations.ts:67:  const open = flags.filter((f) => f.code !== 'CALIBRATION' && f.lotType !== 'CONSIGNMENT' && (f.lotType === 'ORDER' || f.marks.some((m) => ready.has(m.trim().toUppe
src/lib/cockpit/integrations.ts:68:  const lots = new Map<string, string[]>();
src/lib/cockpit/integrations.ts:69:  for (const f of open) lots.set(f.lotLabel, [...(lots.get(f.lotLabel) ?? []), f.label]);
src/lib/cockpit/integrations.ts:70:  return { count: open.length, lots: [...lots.entries()].map(([lot, items]) => ({ lot, items: [...new Set(items)] })) };
src/lib/cockpit/readiness.ts:5: * Projected readiness of a lot for the client inspection:
src/lib/costing/calc.ts:40:import { REGULAR_SUPPLIERS_DEFAULT, RM_FIRM_MAX_DAYS_DEFAULT, baseRate, shortCutExtra, steelLot, type BaseRate, type SteelLot } from './rmRate';
src/lib/costing/calc.ts:138:  // Puja 01-12-2026: total bolt kg of a costing below this = small-lot nuts & bolts rate (NB_RATE SMALL_LOT).
src/lib/costing/calc.ts:139:  NB_SMALL_LOT_KG: { label: 'Nuts & bolts small-lot threshold (total bolt kg)', units: ['kg'], subject: 'DEFAULT', perSubject: false },
src/lib/costing/calc.ts:500:  nutsBolts: { cost: number; sell: number; perSetSell: number | null; lot?: NbLot };
src/lib/costing/calc.ts:502:  steelLot?: SteelLot;
src/lib/costing/calc.ts:543:/** Nuts & bolts lot rule (Puja 01-12-2026): which rate basis applied to the per-kg bolt lines. */
src/lib/costing/calc.ts:544:export interface NbLot {
src/lib/costing/calc.ts:554:/** Default small-lot threshold when the Costing Master has no NB_SMALL_LOT_KG row. */
src/lib/costing/calc.ts:557:/** Pure: decide the nuts & bolts lot basis from the total bolt kg. */
src/lib/costing/calc.ts:558:export function nbLotRule(totalKg: number, thresholdKg: number, smallLotRate: number | null): NbLot {
src/lib/costing/calc.ts:567:      ? `Nuts & bolts small lot: ${kg} kg < ${thresholdKg} kg – small-lot rate Rs ${smallLotRate}/kg used`
src/lib/costing/calc.ts:729:  // Nuts & bolts lot (Puja 01-12-2026): total bolt kg (per-kg weight lines in scope) vs the threshold.
src/lib/costing/calc.ts:736:  const nbLot = nbTotalKg > 0 ? nbLotRule(nbTotalKg, nbThresholdRow ? nbThresholdRow.value : NB_SMALL_LOT_KG_DEFAULT, nbSmallRow && nbSmallRow.unit === 'Rs/kg' ? nbSmallRow
src/lib/costing/calc.ts:753:  const lot = steelKg > 0
src/lib/costing/calc.ts:754:    ? steelLot(steelKg, { TRUCK_10MT: lotVal('RM_LOT_SLAB_KG', 'TRUCK_10MT'), PART_5MT: lotVal('RM_LOT_SLAB_KG', 'PART_5MT'), SMALL_1MT: lotVal('RM_LOT_SLAB_KG', 'SMALL_1MT
src/lib/costing/calc.ts:756:  if (lot) take('RM_LOT_EXTRA', lot.slab, false);
src/lib/costing/calc.ts:832:      const small = nbLot?.applied === 'SMALL_LOT' && !!(l.unitWtKg && l.unitWtKg > 0);
src/lib/costing/calc.ts:852:      const lotNote = small ? `Small-lot rate (bolts ${nbLot!.totalKg} kg < ${nbLot!.thresholdKg} kg)` : null;
src/lib/costing/calc.ts:912:    const slabX = lot?.adder ?? 0;
src/lib/costing/calc.ts:913:    const shortRow = lot?.slab === 'TRUCK_10MT' ? pickRate(input.rates, 'RM_LOT_EXTRA', 'SHORT_CUT_LINE', input.quoteDate, false) : null;
src/lib/costing/calc.ts:914:    const cutX = shortCutExtra(lot?.slab ?? 'LOOSE', cutKg.get(`${key}|${l.lengthMm}`) ?? 0, !!input.stdBarMm && l.lengthMm !== input.stdBarMm, pickRate(input.rates, 'RM_LO
src/lib/costing/calc.ts:1075:  const nutsBolts = { cost: r2(tot(nb, (l) => l.cost)), sell: r2(nbSell), perSetSell: single && single.sets > 0 ? r2(nbSell / single.sets) : null, ...(nbLot ? { lot: nbLot
src/lib/costing/calc.ts:1080:  if (nbLot) messages.push(nbLot.text + '.');
src/lib/costing/calc.ts:1111:  if (lot) messages.unshift(lot.text);
src/lib/costing/calc.ts:1217:    ...(lot ? { steelLot: lot } : {}),
src/lib/costing/poProgress.ts:6://   RM (receipts)   accepted lots (ACCEPTED / ACCEPTED_REPLANNED / DEBIT_NOTE) x Costing Master RM
src/lib/costing/poProgress.ts:38:/** Receipt-lot decisions that count as material received for the order. */
src/lib/costing/poProgress.ts:91:export interface ReceiptLotIn {
src/lib/costing/poProgress.ts:92:  lotId: number;
src/lib/costing/poProgress.ts:154:  receipts: ReceiptLotIn[];
src/lib/costing/poProgress.ts:260:/** Weight of a receipt lot: weighed kg, else measured length x nos x kg/m. */
src/lib/costing/poProgress.ts:261:export function lotKg(lot: Pick<ReceiptLotIn, 'wtKg' | 'measuredLengthMm' | 'nos' | 'sectionKey'>, sectionKgm: Record<string, number>): number {
src/lib/costing/poProgress.ts:262:  if (lot.wtKg !== null && lot.wtKg > 0) return lot.wtKg;
src/lib/costing/poProgress.ts:263:  const k = sectionKgm[lot.sectionKey] ?? 0;
src/lib/costing/poProgress.ts:264:  return (lot.measuredLengthMm / 1000) * lot.nos * k;
src/lib/costing/poProgress.ts:375:  for (const lot of input.receipts) {
src/lib/costing/poProgress.ts:376:    if (!(ACCEPTED_DECISIONS as readonly string[]).includes(lot.decision)) continue;
src/lib/costing/poProgress.ts:377:    const kg = lotKg(lot, input.sectionKgm);
src/lib/costing/poProgress.ts:378:    doneBySection.set(lot.sectionKey, (doneBySection.get(lot.sectionKey) ?? 0) + kg);
src/lib/costing/poProgress.ts:379:    const inv = lot.invoiceRate && lot.invoiceRate > 0 ? { kind: 'INVOICE', subject: lot.receiptNo, value: lot.invoiceRate, unit: 'Rs/kg', effectiveFrom: lot.date } :
src/lib/costing/poProgress.ts:380:    const ordered = inv ?? orderedRateRef(input, lot.sectionKey, lot.date);
src/lib/costing/poProgress.ts:381:    const rate = ordered ? null : rmRateOn(rates, lot.sectionKey, lot.date);
src/lib/costing/poProgress.ts:382:    if (!rate && !ordered) missingRm.add(lot.sectionKey);
src/lib/costing/poProgress.ts:383:    const debit = lot.debitAmount ?? 0;
src/lib/costing/poProgress.ts:387:      date: lot.date,
src/lib/costing/poProgress.ts:390:      ref: `Receipt ${lot.receiptNo} lot #${lot.lotId}`,
src/lib/costing/poProgress.ts:393:        [lot.wtKg && lot.wtKg > 0 ? null : 'weight = measured length x nos x kg/m', inv ? 'actual invoice rate' : ordered ? 'ordered rate (indent "Ordered to")' : nul
src/lib/costing/rmQuote.ts:181:  else if (qty < c.minQtyMt) fails.push(`Rate is for ${qty} MT, less than the ${c.minQtyMt} MT asked (small-lot rate).`);
src/lib/costing/rmRate.ts:11: *  steelLot   whole-costing steel kg -> slab (RM_LOT_SLAB_KG) -> adder (RM_LOT_EXTRA); a short cut-length line in a
src/lib/costing/rmRate.ts:149:export type LotSlab = (typeof LOT_SLABS)[number] | 'LOOSE';
src/lib/costing/rmRate.ts:150:export const LOT_SLAB_LABEL: Record<LotSlab, string> = { TRUCK_10MT: '10 MT+ (full truck)', PART_5MT: '5–10 MT', SMALL_1MT: '1–5 MT', LOOSE: 'under 1 MT' };
src/lib/costing/rmRate.ts:152:export interface SteelLot {
src/lib/costing/rmRate.ts:154:  slab: LotSlab;
src/lib/costing/rmRate.ts:162:export function steelLot(totalKg: number, slabKg: Partial<Record<(typeof LOT_SLABS)[number], number>>, extra: Partial<Record<LotSlab, number>>): SteelLot {
src/lib/costing/rmRate.ts:163:  const slab: LotSlab = LOT_SLABS.find((s) => slabKg[s] !== undefined && totalKg >= slabKg[s]!) ?? 'LOOSE';
src/lib/costing/rmRate.ts:177: * whose kg (all sets) is under the part-lot slab gets RM_LOT_EXTRA SHORT_CUT_LINE on that line only.
src/lib/costing/rmRate.ts:179:export function shortCutExtra(slab: LotSlab, lineKg: number, cutLength: boolean, thresholdKg: number | undefined, extra: number | undefined): number {
src/lib/dedupe.ts:5: * re-submit and is refused; a genuine second lot can be entered after the window (or with confirmRepeat). Pure.
src/lib/dedupe.ts:17:  `The same ${what} was just saved (#${id}, less than ${REPEAT_WINDOW_MIN} minutes ago) – not saved twice (double tap / re-submit). A genuine second lot can be entered after ${R
src/lib/dispatch/unbilled.ts:36:  /** ₹/kg for the value of the lot and where it came from (order rate, party's Tally rate …); null = no value. */
src/lib/dispatch/unbilled.ts:264:  lots: number;
src/lib/dispatch/unbilled.ts:267:  /** Lots without a value (no order / party rate). */
src/lib/dispatch/unbilled.ts:278:    lots: open.length,
src/lib/factory/sampling.ts:7:  lotFrom: number;
src/lib/factory/sampling.ts:8:  lotTo: number | null;
src/lib/factory/sampling.ts:14:  /** Fixed number of pieces per lot (QAP "n pcs per lot"). */
src/lib/factory/sampling.ts:29:/** Row of the IS 2500 table for a lot of `pcs` pieces, or null (no table / below the first row). */
src/lib/factory/sampling.ts:31:  const sorted = [...table].sort((a, b) => a.lotFrom - b.lotFrom);
src/lib/factory/sampling.ts:32:  for (const r of sorted) if (pcs >= r.lotFrom && (r.lotTo === null || pcs <= r.lotTo)) return r;
src/lib/factory/sampling.ts:38: * The sample never exceeds the lot; a lot smaller than the sample (or below the table) is checked 100 %.
src/lib/factory/sampling.ts:45:    return { sampleSize: s, basis: s >= n ? 'ALL' : 'QAP_QTY', codeLetter: null, note: `QAP quantum: ${qap.sampleQty} pcs per lot${s >= n ? ' (whole lot)' : ''}.` };
src/lib/factory/sampling.ts:52:  if (!row) return { sampleSize: n, basis: 'ALL', codeLetter: null, note: 'Lot below the IS 2500 table – every piece checked.' };
src/lib/factory/sampling.ts:53:  if (row.sampleSize >= n) return { sampleSize: n, basis: 'ALL', codeLetter: row.codeLetter, note: `IS 2500 code ${row.codeLetter}: sample ${row.sampleSize} ≥ lot – 
src/lib/factory/sampling.ts:58: * Suggested piece positions (1-based, in the order the pieces come off the machine) spread over the lot,
src/lib/factory/stageEntry.ts:4: * lot by lot (each released card line / cut-stock lot) with the sample check; the first piece of a mark per setup must
src/lib/factory/stageEntry.ts:26:  // R108 (Puja 05-12-2026): annealing is done in-house – same lot entry as the other stages.
src/lib/factory/stageEntry.ts:46:/** Stages entered lot by lot on the Stage entry screen (with plan-card operations). */
src/lib/finance/backwardProfit.ts:2:// usko backward mapping krk order wise profit assesment dikhao – earlier ek lot production k waqt ek hi part ka lot
src/lib/finance/backwardProfit.ts:3:// bnta h to us period ka cost usi order k against lot hoga"). Pure rules (tests/backwardProfit.test.ts).
src/lib/finance/backwardProfit.ts:8://  - Lot-wise period cost: in the old lot production one lot = one part of one order, so a month's cost that cannot be
src/lib/finance/backwardProfit.ts:10://    whose lots went out that month (GI-out / black sale), in proportion to their kg. A month with cost but no output
src/lib/finance/backwardProfit.ts:11://    carries its cost to the next month with output (material bought before the lot runs). Cost after the last output
src/lib/finance/backwardProfit.ts:52: * Lot-wise allocation of period costs. `pools`: month -> cost by head; `output`: month -> order key -> kg out that
src/lib/finance/backwardProfit.ts:110:  /** Share of the cost tied directly (by PO / challan), the rest is lot-wise by period. */
src/lib/finance/backwardProfit.ts:260:/** Month whose lots carry a month's pooled cost: the same month if it has output, else the next month with output; null = none (not allocated). */
src/lib/finance/backwardProfit.ts:273:/** Share of an order in a month's lots (kg / all kg out that month). */
src/lib/finance/readyStock.ts:5://    matched to a ready-stock lot (FIFO against that mark / section) = "Supplied from ready stock – no labour due".
src/lib/finance/readyStock.ts:107:export interface ReadyLot { id: number; markNo: string; sectionKey: string | null; kg: number; pcs: number | null }
src/lib/finance/readyStock.ts:109:export interface ReadyMatch { ref: string; date: string; markNo: string; lotId: number; kg: number; pcs: number | null }
src/lib/finance/readyStock.ts:114: * GI-out / dispatch moves matched to the ready-stock lots of the same mark (and section, when both carry one), oldest
src/lib/finance/readyStock.ts:115: * move first, oldest lot first. Pieces when both sides have them, else kg.
src/lib/finance/readyStock.ts:117:export function matchReadyStock(lots: ReadyLot[], moves: OutMove[]): ReadyMatch[] {
src/lib/finance/readyStock.ts:118:  const left = lots.map((l) => ({ ...l, kgLeft: l.kg, pcsLeft: l.pcs }));
src/lib/finance/readyStock.ts:140:      out.push({ ref: mv.ref, date: mv.date, markNo: mv.markNo, lotId: l.id, kg: r1(kg), pcs });
src/lib/finance/takeover.ts:2:// list (Excel / CSV rows) -> lots; kg of a Tally qty; month buckets. The mass balance and bill check rules live in
src/lib/finance/takeover.ts:7:export interface ReadyListLot {
src/lib/finance/takeover.ts:17:const HEAD: [keyof ReadyListLot, RegExp][] = [
src/lib/finance/takeover.ts:35: * Rows of the uploaded list -> lots. The header row is the first row naming a mark and a kg column (within the first 15
src/lib/finance/takeover.ts:38:export function parseReadyList(rows: unknown[][]): { lots: ReadyListLot[]; skipped: string[] } {
src/lib/finance/takeover.ts:40:  let map: Partial<Record<keyof ReadyListLot, number>> = {};
src/lib/finance/takeover.ts:42:    const m: Partial<Record<keyof ReadyListLot, number>> = {};
src/lib/finance/takeover.ts:54:  const lots: ReadyListLot[] = [];
src/lib/finance/takeover.ts:58:    const get = (k: keyof ReadyListLot) => (map[k] === undefined ? null : r[map[k]!]);
src/lib/finance/takeover.ts:73:    lots.push({
src/lib/finance/takeover.ts:83:  return { lots, skipped };
src/lib/finance/tally.ts:124:      c('order_ref', 'text', ['order no', 'order ref', 'po no', 'po number', 'cost centre', 'lot no']),
src/lib/inspection/core.ts:211:  /** Accepted RM receipt lots of the order. */
src/lib/inspection/core.ts:212:  rmLots: { sectionKey: string; heatNo: string | null }[];
src/lib/inspection/core.ts:219:  /** Packing / weight list made in the app for this lot (auto-checks the item). */
src/lib/inspection/core.ts:232:  items.push({ key: 'lines', label: 'Lot has marks and qty', ok: lines.length > 0, manual: false, detail: lines.length ? `${lines.length} mark(s), ${lines.reduce((s, l) 
src/lib/inspection/core.ts:245:  items.push({ key: 'stage', label: 'Stage inspection done for the lot qty', ok: lines.length > 0 && stageShort.length === 0, manual: false, detail: stageShort.length ? 
src/lib/inspection/core.ts:248:  const noLot = keys.filter((k) => !i.rmLots.some((r) => r.sectionKey === k));
src/lib/inspection/core.ts:249:  const noHeat = keys.filter((k) => i.rmLots.some((r) => r.sectionKey === k && !r.heatNo?.trim()));
src/lib/inspection/core.ts:254:    ok: lines.length > 0 && noLot.length === 0 && noHeat.length === 0 && noKey.length === 0,
src/lib/inspection/core.ts:257:      noLot.length ? `No RM receipt for ${list(noLot)}.` : '',
src/lib/inspection/core.ts:258:      noHeat.length ? `Heat no missing on lots of ${list(noHeat)}.` : '',
src/lib/inspection/core.ts:260:    ].filter(Boolean).join(' ') || 'Heat no recorded for every section of the lot.',
src/lib/inspection/core.ts:264:  items.push({ key: 'galv', label: 'Galvanising record', ok: lines.length > 0 && galvShort.length === 0, manual: false, detail: galvShort.length ? `Galvanised (IN) below
src/lib/inspection/core.ts:291:  if (items.find((c) => c.key === 'lines' && !c.ok)) return 'The lot has no marks with inspection qty.';
src/lib/inspection/core.ts:299:/** Fields a non-Admin (factory) may change on a call: inspection date, lot qty, contact person. */
src/lib/legacy/planningClean.ts:26:  [EXCLUDE_NO_PLANNING_NO]: 'No PLANING NO (cancelled / unplanned line, cannot be linked to a planning lot)',
src/lib/legacy/planningCleanDb.ts:73:     FROM register_lines l JOIN register_planning_lots p ON p.id = l.lot_id
src/lib/legacy/rules.ts:54:  { code: 'X5', title: 'Stock', oldValue: 'S11 Ceebuild Stock', newLogic: 'App store stock / RM lots', flagWhen: 'qty or kg differs', status: 'PENDING_SOURCE', needs: 'Pendi
src/lib/navigation.ts:219:      { key: 'galv-lots', label: 'Galvanising Lots & Zinc', icon: Layers, href: '/factory/galvanising', sub: "Entry" },
src/lib/navigation.ts:228:      { key: 'factory-manual', label: 'Lot Test Manual', icon: BookOpen, href: '/factory/lot-test-manual', sub: "Lab" },
src/lib/packing.ts:2:// lot / DI / dispatch – Part No + mark, pieces, kg black / galvanised, bundle no. Pure: weights + PDF bytes.
src/lib/planning/cutting.ts:45:export interface StockLot {
src/lib/planning/cutting.ts:54:export interface StockUse extends StockLot {
src/lib/planning/cutting.ts:272:  stockIn: StockLot[] = [],
src/lib/planning/cutting.ts:380:      // Store bars that took pieces: count them per lot (lots are opened in order) and take their pieces off the net.
src/lib/planning/cutting.ts:457: * in mark order). Lots for nesting are only validated here; planIndent nests them.
src/lib/planning/cutting.ts:459:function deductStock(pieces: PlanPiece[], lots: StockLot[], sections: Record<string, SectionInfo>, settings: CutSettings) {
src/lib/planning/cutting.ts:463:  for (const lot of lots) {
src/lib/planning/cutting.ts:464:    if (!Number.isInteger(lot.lengthMm) || lot.lengthMm <= 0 || !Number.isInteger(lot.nos) || lot.nos <= 0) {
src/lib/planning/cutting.ts:465:      throw new Error(`Store stock ${lot.sectionKey}: length and nos must be whole numbers > 0`);
src/lib/planning/cutting.ts:467:    const label = sections[lot.sectionKey]?.label ?? lot.sectionKey;
src/lib/planning/cutting.ts:468:    const use: StockUse = { ...lot, sectionLabel: label, pieces: 0, barsUsed: 0 };
src/lib/planning/cutting.ts:470:    if (!lot.forLengthMm) continue;
src/lib/planning/cutting.ts:471:    const marks = left.filter((p) => p.sectionKey === lot.sectionKey && p.lengthMm === lot.forLengthMm && p.qty > 0).sort((a, b) => a.markNo.localeCompare(b.markNo));
src/lib/planning/cutting.ts:472:    const per = piecesPerBar(lot.lengthMm - settings.endAllowanceMm, lot.forLengthMm, settings.kerfMm);
src/lib/planning/cutting.ts:475:      warnings.push(`Store ${label} ${lot.nos} × ${lot.lengthMm} mm: ${per < 1 ? `too short for ${lot.forLengthMm} mm pieces` : `no ${lot.forLengthMm} mm piece left to
src/lib/planning/cutting.ts:478:    let take = Math.min(need, per * lot.nos);
src/lib/planning/cutting.ts:514:export function planWithComparison(pieces: PlanPiece[], sections: Record<string, SectionInfo>, settings: CutSettings, strategy: Strategy, stock: StockLot[] = []) {
src/lib/planning/cutting.ts:530:export interface ReceivedLot {
src/lib/planning/cutting.ts:532:  /** Measured (actual) length of the bars in the lot. */
src/lib/planning/cutting.ts:581:export function replan(lots: ReceivedLot[], input: PlanPiece[], sections: Record<string, SectionInfo>, settings: CutSettings): ReplanResult {
src/lib/planning/cutting.ts:593:  for (const l of lots) {
src/lib/planning/cutting.ts:594:    if (!Number.isInteger(l.lengthMm) || l.lengthMm <= 0 || !Number.isInteger(l.nos) || l.nos <= 0) throw new Error('Lot length and nos must be whole numbers > 0');
src/lib/planning/dailyPlan.ts:14:import { bestFill, consumedMm } from './lotMapping';
src/lib/planning/dailyPlan.ts:27:  /** 0 = old stock bar reserved for it, 1 = new bar (received lot) reserved, 2 = no reservation. */
src/lib/planning/indentExcel.ts:119:    const lots = stock.filter((s) => s.sectionKey === l.sectionKey && (l.lineType === 'STANDARD' ? !s.forLengthMm : l.lineType === 'CUSTOM' && s.forLengthMm === L) 
src/lib/planning/indentExcel.ts:120:    if (!lots.length) return '';
src/lib/planning/indentExcel.ts:124:    const what = lots.map((s) => `${s.nos} ${s.lengthMm >= settings.stdBarMm ? (s.nos === 1 ? 'full bar' : 'full bars') : s.nos === 1 ? 'offcut' : 'offcuts'} of ${s
src/lib/planning/indentExcel.ts:125:    const pcs = lots.reduce((a, s) => a + s.pieces, 0);
src/lib/planning/indentExcel.ts:268:  for (const lots of groups.values()) {
src/lib/planning/indentExcel.ts:269:    const s0 = lots[0];
src/lib/planning/indentExcel.ts:276:    const material = lots
src/lib/planning/indentExcel.ts:285:    offcut.push([s0.sectionKey, lineTxt, material, { v: lots.reduce((a, s) => a + s.pieces, 0), z: '#,##0' }, b0, b1, kgSaved]);
src/lib/planning/indentView.ts:117:export interface MatchLot {
src/lib/planning/indentView.ts:132:  lotIds: number[];
src/lib/planning/indentView.ts:140:  /** Flag of the line(s) the lot was booked against. */
src/lib/planning/indentView.ts:159: * Book each received lot (not rejected) against the indent lines of the same section and ordered
src/lib/planning/indentView.ts:161: * left goes on the last matching line (excess). Lots with no such line: "not on the indent".
src/lib/planning/indentView.ts:163:export function matchReceipts(lines: MatchLine[], lots: MatchLot[]): { byLine: Map<number, LineReceipt>; byLot: Map<number, LotMatch> } {
src/lib/planning/indentView.ts:165:  for (const l of lines) byLine.set(l.id, { receivedBars: 0, receivedKg: 0, lotIds: [], diffBars: -l.orderedBars, flag: 'OK' });
src/lib/planning/indentView.ts:168:  for (const lot of [...lots].sort((a, b) => a.id - b.id)) {
src/lib/planning/indentView.ts:169:    if (lot.decision === 'REJECTED') continue;
src/lib/planning/indentView.ts:171:      .filter((l) => l.sectionKey === lot.sectionKey && l.barLengthMm === lot.orderedLengthMm)
src/lib/planning/indentView.ts:172:      .sort((a, b) => Number(sameSupplier(b.supplier, lot.supplier)) - Number(sameSupplier(a.supplier, lot.supplier)) || a.id - b.id);
src/lib/planning/indentView.ts:174:    let left = lot.nos;
src/lib/planning/indentView.ts:183:        rec.receivedKg += lot.wtKg !== null ? (lot.wtKg * take) / lot.nos : 0;
src/lib/planning/indentView.ts:192:      rec.receivedKg += lot.wtKg !== null ? (lot.wtKg * left) / lot.nos : 0;
src/lib/planning/indentView.ts:195:    for (const id of new Set(used)) byLine.get(id)!.lotIds.push(lot.id);
src/lib/planning/indentView.ts:196:    lotLines.set(lot.id, [...new Set(used)]);
src/lib/planning/indentView.ts:204:  const byLot = new Map<number, LotMatch>();
src/lib/planning/indentView.ts:205:  for (const lot of lots) {
src/lib/planning/indentView.ts:206:    if (lot.decision === 'REJECTED') {
src/lib/planning/indentView.ts:207:      byLot.set(lot.id, { lineIds: [], flag: 'OK', message: 'Rejected lot: not counted against the order' });
src/lib/planning/indentView.ts:210:    const ids = lotLines.get(lot.id) ?? [];
src/lib/planning/indentView.ts:212:      byLot.set(lot.id, { lineIds: [], flag: 'NOT_ON_INDENT', message: `No indent line for ${lot.sectionKey} ${lot.orderedLengthMm} mm` });
src/lib/planning/indentView.ts:225:    byLot.set(lot.id, { lineIds: ids, flag, message });
src/lib/planning/indentView.ts:227:  return { byLine, byLot };
src/lib/planning/jobSteps.ts:12:import { consumedMm } from './lotMapping';
src/lib/planning/lotMapping.ts:4://  - Every received lot (section + measured length + nos) is mapped against the open demand of
src/lib/planning/lotMapping.ts:7://  - Shorter: re-nest the lot: first the planned pieces as far as they fit, then the best fill
src/lib/planning/lotMapping.ts:10://    plus a debit note for the short length. Otherwise the WHOLE lot is rejected.
src/lib/planning/lotMapping.ts:11://  - The decision is per lot (section + length, all nos together), never per bar.
src/lib/planning/lotMapping.ts:59:export interface LotPattern {
src/lib/planning/lotMapping.ts:71:export interface LotMapping {
src/lib/planning/lotMapping.ts:72:  lotId: number;
src/lib/planning/lotMapping.ts:79:  patterns: LotPattern[];
src/lib/planning/lotMapping.ts:85:  /** Planned pieces (by length) the lot no longer gives: move to the shortfall. */
src/lib/planning/lotMapping.ts:100:  lots: LotMapping[];
src/lib/planning/lotMapping.ts:101:  /** Pieces still uncut after all accepted lots (this order's demand only). */
src/lib/planning/lotMapping.ts:103:  /** Lots rejected, in totality: what purchase sends back. */
src/lib/planning/lotMapping.ts:105:  debitNotes: { lotId: number; sectionLabel: string; orderedLengthMm: number; measuredLengthMm: number; nos: number; kg: number; amount: number | null }[];
src/lib/planning/lotMapping.ts:232:function cutLot(barMm: number, nos: number, pool: Pool, planned: number[], mode: 'PLANNED_FIRST' | 'BEST_FIT', s: MapSettings, scope: Scope = 'ALL') {
src/lib/planning/lotMapping.ts:233:  const patterns: LotPattern[] = [];
src/lib/planning/lotMapping.ts:264:  const plannedWaste = barWaste(lot.orderedLengthMm, planned, s);
src/lib/planning/lotMapping.ts:265:  const plannedScrapPct = planned.length ? (plannedWaste.scrapMm / lot.orderedLengthMm) * 100 : 0;
src/lib/planning/lotMapping.ts:268:  const scrapPct = usedBars ? (scrapMm / (usedBars * lot.measuredLengthMm)) * 100 : 0;
src/lib/planning/lotMapping.ts:270:  const piecesPlanned = planned.length * lot.nos;
src/lib/planning/lotMapping.ts:274:  for (const l of planned) want.set(l, (want.get(l) ?? 0) + lot.nos);
src/lib/planning/lotMapping.ts:284:    scrapKg: lot.kgPerM ? r3((scrapMm / 1000) * lot.kgPerM) : 0,
src/lib/planning/lotMapping.ts:293: * Map the received lots of one order against the open demand, in order: lots at/over the ordered
src/lib/planning/lotMapping.ts:294: * length first (they cut as planned), then short lots (longest first). `demand` = pieces still to
src/lib/planning/lotMapping.ts:295: * cut, per section; pieces taken by a lot are not offered to the next one.
src/lib/planning/lotMapping.ts:307:  const order = [...lots].sort((a, b) => {
src/lib/planning/lotMapping.ts:312:  const out = new Map<number, LotMapping>();
src/lib/planning/lotMapping.ts:313:  for (const lot of order) {
src/lib/planning/lotMapping.ts:314:    const pool = poolOf(lot.sectionKey);
src/lib/planning/lotMapping.ts:315:    const short = lot.measuredLengthMm < lot.orderedLengthMm;
src/lib/planning/lotMapping.ts:317:    const planned = lot.plannedCuts && lot.plannedCuts.length ? [...lot.plannedCuts].sort((a, b) => b - a) : choosePattern(lot.orderedLengthMm, pool, [], 'BEST_FIT',
src/lib/planning/lotMapping.ts:318:    const base = { lotId: lot.id, sectionKey: lot.sectionKey, sectionLabel: lot.sectionLabel, orderedLengthMm: lot.orderedLengthMm, measuredLengthMm: lot.measuredLen
src/lib/planning/lotMapping.ts:319:    const shortKg = lot.kgPerM ? r3(((lot.orderedLengthMm - lot.measuredLengthMm) / 1000) * lot.nos * lot.kgPerM) : 0;
src/lib/planning/lotMapping.ts:321:    let chosen: { method: string; pool: Pool; patterns: LotPattern[]; unusedBars: number } | null = null;
src/lib/planning/lotMapping.ts:326:      const r = cutLot(lot.measuredLengthMm, lot.nos, p, planned, 'PLANNED_FIRST', s);
src/lib/planning/lotMapping.ts:329:      reason = `Measured ${lot.measuredLengthMm} mm >= ordered ${lot.orderedLengthMm} mm: cut as planned.`;
src/lib/planning/lotMapping.ts:332:      type Attempt = { method: string; pool: Pool; patterns: LotPattern[]; unusedBars: number; sum: ReturnType<typeof summarise> };
src/lib/planning/lotMapping.ts:339:        const r = cutLot(lot.measuredLengthMm, lot.nos, p, planned, mode, s, scope);
src/lib/planning/lotMapping.ts:341:        const a = { method, pool: p, ...r, sum: summarise(lot, planned, r.patterns, r.unusedBars, s) };
src/lib/planning/lotMapping.ts:348:      const shortBy = lot.orderedLengthMm - lot.measuredLengthMm;
src/lib/planning/lotMapping.ts:358:          ? `Short ${shortBy} mm. Best re-nest gives extra scrap ${usable[0].sum.extraScrapPct}% > limit ${s.scrapLimitPct}%: whole lot rejected (Admin can override 
src/lib/planning/lotMapping.ts:359:          : `Short ${shortBy} mm and no open demand of ${lot.sectionLabel} fits in ${lot.measuredLengthMm} mm: whole lot rejected.`;
src/lib/planning/lotMapping.ts:362:    const decision = lot.overrideDecision && lot.overrideDecision !== 'PENDING' ? lot.overrideDecision : auto;
src/lib/planning/lotMapping.ts:364:    if (accepted && chosen) pools.set(lot.sectionKey, chosen.pool);
src/lib/planning/lotMapping.ts:365:    const sum = summarise(lot, planned, chosen?.patterns ?? [], chosen?.unusedBars ?? lot.nos, s);
src/lib/planning/lotMapping.ts:367:    out.set(lot.id, {
src/lib/planning/lotMapping.ts:376:      debitAmount: debit && lot.ratePerKg !== null ? r2(shortKg * lot.ratePerKg) : null,
src/lib/planning/lotMapping.ts:380:  const mapped = lots.map((l) => out.get(l.id)!);
src/lib/planning/lotMapping.ts:382:  // Sections with demand but no lot at all are short too.
src/lib/planning/lotMapping.ts:385:    lots: mapped,
src/lib/planning/lotMapping.ts:390:        const kgm = lots.find((l) => l.id === m.lotId)?.kgPerM ?? null;
src/lib/planning/lotMapping.ts:395:      .map((m) => ({ lotId: m.lotId, sectionLabel: m.sectionLabel, orderedLengthMm: m.orderedLengthMm, measuredLengthMm: m.measuredLengthMm, nos: m.nos, kg: m.debitK
src/lib/planning/lotMapping.ts:400:export function describeLotPattern(p: LotPattern): string {
src/lib/planning/mappingFix.ts:4: * lots → stock reuse plan → instruction mails → short-supply mails; several = earliest due date), shortage
src/lib/planning/mappingFix.ts:49:  /** a = open BOM line (incl. additional-supply lot line), b = stock reuse plan, c = HO instruction mail, d = short-supply mail */
src/lib/planning/mappingFix.ts:61:  lotLineId?: number | null;
src/lib/planning/mappingFix.ts:91:/** Additional-supply lot progress: pieces done of pieces short per line. */
src/lib/planning/prodStages.ts:90:  /** Home-cockpit forecast of the order (worst lot), null when not forecast. */
src/lib/planning/prodStages.ts:109:/** Worst (highest) priority of several (e.g. the DI lots of one order). */
src/lib/planning/prodStages.ts:124: * Sections with open BOM balance and no bar to plan from: nothing in store / accepted lots
src/lib/planning/receiptPlan.ts:3://  - Lots of the chosen receipts (vendor + receipt dates) are grouped per section + measured bar length; OK-length lots
src/lib/planning/receiptPlan.ts:4://    are planned first, then lots whose short / over length was decided (Use = accepted / Debit note). Lots still
src/lib/planning/receiptPlan.ts:5://    waiting for a decision (pending / vendor hold / short / over tolerance) and rejected lots are never planned.
src/lib/planning/receiptPlan.ts:6://  - Each bar group is split per order by the lot shares (null order = Free stock, any receipt order by priority).
src/lib/planning/receiptPlan.ts:11:import { consumedMm } from './lotMapping';
src/lib/planning/receiptPlan.ts:129:export interface LotIn {
src/lib/planning/receiptPlan.ts:130:  lotId: number;
src/lib/planning/receiptPlan.ts:143:  lotIds: number[];
src/lib/planning/receiptPlan.ts:147:/** Usable lots -> bar groups per section + measured length + class (OK first, then decided; longest bar first). */
src/lib/planning/receiptPlan.ts:148:export function groupReceiptBars(lots: LotIn[]): BarGroup[] {
src/lib/planning/receiptPlan.ts:150:  for (const l of lots) {
src/lib/planning/receiptPlan.ts:153:    const g: BarGroup = m.get(k) ?? { sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, cls: l.cls, byOrder: new Map(), lotIds: [], total: 0 };
src/lib/planning/receiptPlan.ts:154:    g.lotIds.push(l.lotId);
src/lib/planning/receiptPlan.ts:173:  // Decided lots are trimmed before OK lots (OK lots are planned first).
src/lib/planning/stockMissing.ts:1:// "Stock missing" box of the Daily Plan (user 04-12-2026): one row per section + order lot with indent / PO status,
src/lib/planning/stockMissing.ts:62: * bars up to 7 m); a section below the split minimum (2 MT, all open orders together) → small-lot purchaser
src/lib/planning/stockMissing.ts:87:  /** Bars of the section available now (store / accepted lots less open plans). */
src/lib/planning/supplierCopy.ts:70:    ['Supply conditions (every lot)'],
src/lib/planning/supplierRouting.ts:96:  /** Sections whose held lines on other indents are now released to the small-lot purchaser. */
src/lib/po/multiPo.ts:1:// Several customer POs in one mail (26-11: "PO and MC Second Lot – UPCL" carries NC26Y-00016,
src/lib/po/normalise.ts:140:  [/^(lot|ls|lumpsum|lump sum|job)$/, 'LOT'],
src/lib/po/threadHandled.ts:5:// comes in: e.g. 25-11 the UPCL second-lot thread ended with a bounce and was discarded; on 26-11
src/lib/purchase/annexurePdf.ts:161:    'Every lot with a valid mill test certificate. Rejection, if any, is per size lot in totality.',
src/lib/purchase/position.ts:9: *  Received      = receipt lots not rejected, by order + section (lot kg = standard kg).
src/lib/purchase/section.ts:60: * Received kg per RM indent line: GRN lots are booked per order + section, so each order + section's received kg is
src/lib/qa/flags.ts:3:// - A steel lot without a traceable mill TC is NOT blocked: it can be issued to production and shows
src/lib/qa/flags.ts:4://   "NABL TEST TO BE ARRANGED" (on the lot, on every card using it, on the order) until the NABL
src/lib/qa/flags.ts:5://   report (QAP 1.2) is uploaded against the lot. There is no QUARANTINE status.
src/lib/qa/flags.ts:7://   per galv lot, final inspection, calibration F-09) work the same way: flagged, never blocking.
src/lib/qa/flags.ts:9:// - An inspection call / offer cannot be raised while a flag is open on a lot that holds any of the
src/lib/qa/flags.ts:11:import type { QaFormKey, QaLotType } from './forms';
src/lib/qa/flags.ts:15:  lotType: QaLotType;
src/lib/qa/flags.ts:16:  lotId: number | null;
src/lib/qa/flags.ts:17:  lotLabel: string;
src/lib/qa/flags.ts:23:  /** Marks made from / contained in the lot (upper case). Empty for order-level flags. */
src/lib/qa/flags.ts:28:export interface FlagLot {
src/lib/qa/flags.ts:36:  lotType: string;
src/lib/qa/flags.ts:37:  lotId: number | null;
src/lib/qa/flags.ts:47:  rmLots: (FlagLot & { hasTc: boolean })[];
src/lib/qa/flags.ts:48:  stockLots: FlagLot[];
src/lib/qa/flags.ts:49:  fabLots: FlagLot[];
src/lib/qa/flags.ts:50:  galvLots: FlagLot[];
src/lib/qa/flags.ts:51:  consignments: FlagLot[];
src/lib/qa/flags.ts:65:function onLot(records: FlagRecord[], lotType: QaLotType, lotId: number) {
src/lib/qa/flags.ts:66:  return records.filter((r) => r.lotType === lotType && r.lotId === lotId);
src/lib/qa/flags.ts:69:/** Records against the whole order that cover one of the lot's marks (no mark = whole order). */
src/lib/qa/flags.ts:72:  return records.filter((r) => r.lotType === 'ORDER' && (!r.markNo || set.has(up(r.markNo))));
src/lib/qa/flags.ts:77:/** The NABL flag of one steel lot (also used on stock / receipt screens and job cards). */
src/lib/qa/flags.ts:87:  for (const l of i.rmLots) {
src/lib/qa/flags.ts:88:    const mine = onLot(recs, 'RM_LOT', l.id);
src/lib/qa/flags.ts:90:      out.push({ lotType: 'RM_LOT', lotId: l.id, lotLabel: l.label, code: 'NABL', label: NABL_FLAG, qapSl: '1.2', closesWith: 'NABL_REPORT', marks: l.marks, detail: 'No traceabl
src/lib/qa/flags.ts:93:      out.push({ lotType: 'RM_LOT', lotId: l.id, lotLabel: l.label, code: 'RM_INCOMING', label: 'INCOMING INSPECTION RECORD TO BE ARRANGED', qapSl: '1.3', closesWith: 'RM_INCOMI
src/lib/qa/flags.ts:96:  for (const l of i.stockLots) {
src/lib/qa/flags.ts:97:    const mine = onLot(recs, 'STOCK', l.id);
src/lib/qa/flags.ts:99:      out.push({ lotType: 'STOCK', lotId: l.id, lotLabel: l.label, code: 'NABL', label: NABL_FLAG, qapSl: '1.2', closesWith: 'NABL_REPORT', marks: l.marks, detail: 'Store stock 
src/lib/qa/flags.ts:104:  if (i.hasBoughtOuts && !recs.some((r) => r.lotType === 'ORDER' && closes(r, ['BOUGHT_OUT'], false))) {
src/lib/qa/flags.ts:105:    out.push({ lotType: 'ORDER', lotId: null, lotLabel: 'Bought-out items', code: 'BOUGHT_OUT', label: 'BOUGHT-OUT INSPECTION RECORD TO BE ARRANGED', qapSl: '1.6', closesWith: 
src/lib/qa/flags.ts:107:  for (const l of i.fabLots) {
src/lib/qa/flags.ts:108:    const pool = [...onLot(recs, 'FAB_LOT', l.id), ...onOrderFor(recs, l.marks)].filter((r) => r.form === 'STAGE');
src/lib/qa/flags.ts:110:      out.push({ lotType: 'FAB_LOT', lotId: l.id, lotLabel: l.label, code: 'STAGE', label: 'PROCESS INSPECTION RECORD TO BE ARRANGED', qapSl: '2.3', closesWith: 'STAGE', marks:
src/lib/qa/flags.ts:113:      out.push({ lotType: 'FAB_LOT', lotId: l.id, lotLabel: l.label, code: 'DPT', label: 'DPT RECORD TO BE ARRANGED', qapSl: '3.3', closesWith: 'STAGE', marks: l.marks });
src/lib/qa/flags.ts:116:  for (const l of i.galvLots) {
src/lib/qa/flags.ts:117:    if (!onLot(recs, 'GALV_LOT', l.id).some((r) => closes(r, ['GALVANIZING'], true))) {
src/lib/qa/flags.ts:118:      out.push({ lotType: 'GALV_LOT', lotId: l.id, lotLabel: l.label, code: 'GALV', label: 'PREECE / STRIPPING TEST TO BE ARRANGED', qapSl: '5.4–5.6', closesWith: 'GALVANIZIN
src/lib/qa/flags.ts:122:    const pool = [...onLot(recs, 'CONSIGNMENT', l.id), ...recs.filter((r) => r.lotType === 'ORDER')];
src/lib/qa/flags.ts:124:      out.push({ lotType: 'CONSIGNMENT', lotId: l.id, lotLabel: l.label, code: 'FINAL', label: 'FINAL INSPECTION RECORD TO BE ARRANGED', qapSl: '7.1', closesWith: 'FINAL', mark
src/lib/qa/flags.ts:131:      lotType: 'ORDER',
src/lib/qa/flags.ts:132:      lotId: null,
src/lib/qa/flags.ts:133:      lotLabel: 'Instruments (F-09)',
src/lib/qa/flags.ts:145:/** Flags that stop an inspection call for these marks: order-level ones and lots holding a called mark. */
src/lib/qa/flags.ts:149:  return flags.filter((f) => f.lotType !== 'CONSIGNMENT' && ((f.lotType === 'ORDER' && !f.marks.length) || f.marks.some((m) => set.has(up(m)))));
src/lib/qa/flags.ts:152:/** Lot-wise grouping for the compliance view / inspection call screen. */
src/lib/qa/flags.ts:153:export function groupByLot(flags: QaFlag[]): { key: string; lotType: QaLotType; lotId: number | null; lotLabel: string; flags: QaFlag[] }[] {
src/lib/qa/flags.ts:154:  const m = new Map<string, { key: string; lotType: QaLotType; lotId: number | null; lotLabel: string; flags: QaFlag[] }>();
src/lib/qa/flags.ts:156:    const key = `${f.lotType}:${f.lotId ?? f.lotLabel}`;
src/lib/qa/flags.ts:157:    if (!m.has(key)) m.set(key, { key, lotType: f.lotType, lotId: f.lotId, lotLabel: f.lotLabel, flags: [] });
src/lib/qa/forms.ts:7:export type QaLotType = 'RM_LOT' | 'STOCK' | 'FAB_LOT' | 'GALV_LOT' | 'CONSIGNMENT' | 'ORDER';
src/lib/qa/forms.ts:9:export const LOT_TYPE_LABEL: Record<QaLotType, string> = {
src/lib/qa/forms.ts:10:  RM_LOT: 'RM receipt lot',
src/lib/qa/forms.ts:11:  STOCK: 'Store stock lot',
src/lib/qa/forms.ts:12:  FAB_LOT: 'Fab lot (galv OUT challan)',
src/lib/qa/forms.ts:13:  GALV_LOT: 'Galv lot (galv IN challan)',
src/lib/qa/forms.ts:44:  /** Lots this record may be raised against (first = default). */
src/lib/qa/forms.ts:45:  lotTypes: QaLotType[];
src/lib/qa/forms.ts:106:    lotTypes: ['RM_LOT', 'STOCK'],
src/lib/qa/forms.ts:132:    lotTypes: ['ORDER'],
src/lib/qa/forms.ts:152:    title: 'Mill test certificate (lot traceability)',
src/lib/qa/forms.ts:154:    lotTypes: ['STOCK', 'RM_LOT'],
src/lib/qa/forms.ts:168:    lotTypes: ['STOCK', 'RM_LOT'],
src/lib/qa/forms.ts:187:    lotTypes: ['ORDER', 'FAB_LOT'],
src/lib/qa/forms.ts:201:    lotTypes: ['GALV_LOT'],
src/lib/qa/forms.ts:229:    lotTypes: ['ORDER', 'CONSIGNMENT', 'GALV_LOT'],
src/lib/qa/forms.ts:249:    lotTypes: ['CONSIGNMENT', 'ORDER'],
src/lib/qa/labLots.ts:1:// Chemical / mechanical test lots (user 05-12-2026). Pure and client-safe.
src/lib/qa/labLots.ts:2://  - Weekly production lots per order + section: the week's cut pieces (production entries, cutting) by ISO week,
src/lib/qa/labLots.ts:3://    closed at Monday 00:00; the running week is the "Current lot – as on <date>", open for tests at once. Being a
src/lib/qa/labLots.ts:6://    mechanical 1 per heat per section per lot.
src/lib/qa/labLots.ts:34:export const lotNo = (kind: TestKind, year: number, week: number, orderId: number, sectionKey: string) => `${KIND_PREFIX[kind]}-${year}-W${String(week).padStart(2, '0')}-${ord
src/lib/qa/labLots.ts:37:export interface WeekLot {
src/lib/qa/labLots.ts:53:/** Weekly lots per order + section; the week containing `today` is the current (running) lot. */
src/lib/qa/labLots.ts:54:export function weeklyLots(entries: ProdEntry[], today: string): WeekLot[] {
src/lib/qa/labLots.ts:56:  const m = new Map<string, WeekLot>();
src/lib/qa/labLots.ts:61:    const lot = m.get(key) ?? { key, year: w.year, week: w.week, from: w.monday, to: w.sunday, current: w.year === cur.year && w.week === cur.week, orderId: e.orderId, poNumbe
src/lib/qa/labLots.ts:62:    const mk = lot.marks.find((x) => x.markNo === e.markNo);
src/lib/qa/labLots.ts:66:    } else lot.marks.push({ markNo: e.markNo, pcs: e.pcs, kg: e.kg });
src/lib/qa/labLots.ts:67:    lot.pcs += e.pcs;
src/lib/qa/labLots.ts:68:    lot.kg = lot.kg === null || e.kg === null ? null : Math.round((lot.kg + e.kg) * 1000) / 1000;
src/lib/qa/labLots.ts:69:    m.set(key, lot);
src/lib/qa/labLots.ts:77: * Samples of a lot (default rule): chemical – one per heat not yet tested for this order + section in an earlier lot;
src/lib/qa/labLots.ts:78: * mechanical – one per heat of the lot. Unknown heat = one sample "heat not recorded".
src/lib/qa/labLots.ts:80:export function lotSamples(kind: TestKind, lot: WeekLot, heats: string[], testedChemHeats: Set<string>): SampleRow[] {
src/lib/qa/labLots.ts:83:  const mark = [...lot.marks].sort((a, b) => b.pcs - a.pcs)[0]?.markNo ?? null;
src/lib/qa/labLots.ts:112:/** Sample / lot overall: any Fail = FAIL; all measured params recorded = PASS; else PENDING. */
src/lib/qa/limits.ts:2:// automatic NCR (F-10), sampling counters per lot, the first-piece rule and the per-fab-lot 4.1
src/lib/qa/limits.ts:9://   ARRANGED items: they block the lot's inspection call and show on the compliance view.
src/lib/qa/limits.ts:10:// - Sampling rule per check line: 100% / n per lot / n per m pieces / n per heat. Required vs done per
src/lib/qa/limits.ts:11://   lot; a shortfall is a TO BE ARRANGED item.
src/lib/qa/limits.ts:13:import { coatingMean, type QaFormKey, type QaLotType, type QaStage } from './forms';
src/lib/qa/limits.ts:20:  PER_LOT: 'n per lot',
src/lib/qa/limits.ts:187:  lotType: string;
src/lib/qa/limits.ts:188:  lotId: number | null;
src/lib/qa/limits.ts:189:  lotLabel: string | null;
src/lib/qa/limits.ts:195:export function ncrFlags(ncrs: NcrFact[], lotMarks: (lotType: string, lotId: number | null) => string[]): QaFlag[] {
src/lib/qa/limits.ts:199:      lotType: n.lotType as QaLotType,
src/lib/qa/limits.ts:200:      lotId: n.lotId,
src/lib/qa/limits.ts:201:      lotLabel: n.lotLabel ?? 'Whole order',
src/lib/qa/limits.ts:206:      marks: n.markNo ? [n.markNo.toUpperCase()] : n.lotType === 'ORDER' ? [] : lotMarks(n.lotType, n.lotId),
src/lib/qa/limits.ts:213:/** Lot each format is counted on. */
src/lib/qa/limits.ts:214:export const SAMPLING_LOT: Partial<Record<QaFormKey, QaLotType>> = {
src/lib/qa/limits.ts:221:export interface SamplingLot {
src/lib/qa/limits.ts:222:  lotType: QaLotType;
src/lib/qa/limits.ts:227:  /** Pieces of the lot that go through a stage (marks whose routing needs it). Missing = all. */
src/lib/qa/limits.ts:235:  lotType: string;
src/lib/qa/limits.ts:236:  lotId: number | null;
src/lib/qa/limits.ts:241:export function lotPieces(line: CheckLine, lot: SamplingLot): number {
src/lib/qa/limits.ts:242:  if (line.stage && lot.piecesByStage && line.stage in lot.piecesByStage) return lot.piecesByStage[line.stage as QaStage] ?? 0;
src/lib/qa/limits.ts:243:  return lot.pieces;
src/lib/qa/limits.ts:246:export function requiredSamples(line: CheckLine, lot: SamplingLot): number {
src/lib/qa/limits.ts:247:  const pieces = lotPieces(line, lot);
src/lib/qa/limits.ts:258:      return Math.min(pieces, Math.max(1, lot.heats) * n);
src/lib/qa/limits.ts:264:/** Pieces checked for a line on a lot: rows with a reading (a "Pcs checked" column counts as that many). */
src/lib/qa/limits.ts:265:export function doneSamples(line: CheckLine, lot: SamplingLot, records: SamplingRecord[]): number {
src/lib/qa/limits.ts:266:  const marks = new Set(lot.marks.map((m) => m.toUpperCase()));
src/lib/qa/limits.ts:270:    const onLot = r.lotType === lot.lotType && r.lotId === lot.id;
src/lib/qa/limits.ts:271:    const onOrder = r.lotType === 'ORDER';
src/lib/qa/limits.ts:272:    if (!onLot && !onOrder) continue;
src/lib/qa/limits.ts:290:  lotType: QaLotType;
src/lib/qa/limits.ts:291:  lotId: number;
src/lib/qa/limits.ts:292:  lotLabel: string;
src/lib/qa/limits.ts:297:export function samplingStatus(lines: CheckLine[], lots: SamplingLot[], records: SamplingRecord[]): SamplingStatus[] {
src/lib/qa/limits.ts:303:    for (const lot of lots.filter((l) => l.lotType === lt)) {
src/lib/qa/limits.ts:304:      const required = requiredSamples(line, lot);
src/lib/qa/limits.ts:306:      out.push({ code: line.code, label: line.label, lotType: lt, lotId: lot.id, lotLabel: lot.label, required, done: doneSamples(line, lot, records) });
src/lib/qa/limits.ts:313:export function samplingFlags(status: SamplingStatus[], lines: CheckLine[], lots: SamplingLot[]): QaFlag[] {
src/lib/qa/limits.ts:318:      const lot = lots.find((l) => l.lotType === s.lotType && l.id === s.lotId);
src/lib/qa/limits.ts:320:        lotType: s.lotType,
src/lib/qa/limits.ts:321:        lotId: s.lotId,
src/lib/qa/limits.ts:322:        lotLabel: s.lotLabel,
src/lib/qa/limits.ts:327:        marks: lot?.marks ?? [],
src/lib/qa/limits.ts:381:// ------------------------------------------------------------------ 4.1 release per fab lot
src/lib/qa/limits.ts:386: * Galvanising OUT challan vs the 4.1 releases per fab lot: for every mark, pieces released (all
src/lib/qa/qapParams.ts:6://   evidence). One inspection event = one record of a line at its scope (RM lot, fab lot, galv lot,
src/lib/qa/qapParams.ts:9:// - Sampling: the line's basis gives the required count n for the lot; done = events (sample count).
src/lib/qa/qapParams.ts:10:import type { QaLotType } from './forms';
src/lib/qa/qapParams.ts:49:  lotType: QaLotType | string;
src/lib/qa/qapParams.ts:72:  PCT: '% of the lot (setting SAMPLE_PCT)',
src/lib/qa/qapParams.ts:73:  EACH_LOT: 'n per lot',
src/lib/qa/qapParams.ts:80:  ONE_PER_SECTION_PER_LOT: '1 per section size per lot',
src/lib/qa/qapParams.ts:84:/** IS 2500 Pt 1, general inspection level II: lot size upper bound -> sample size (standard table). */
src/lib/qa/qapParams.ts:109:export interface SampleLot {
src/lib/qa/qapParams.ts:110:  /** Pieces (or nos) in the lot. */
src/lib/qa/qapParams.ts:112:  /** Distinct marks in the lot (first piece of each mark). */
src/lib/qa/qapParams.ts:114:  /** Distinct section sizes (1 for an RM lot). */
src/lib/qa/qapParams.ts:118:/** Required records for one line on one lot. */
src/lib/qa/qapParams.ts:119:export function requiredCount(basis: string, min: number | null, lot: SampleLot, pct: number): number {
src/lib/qa/qapParams.ts:120:  const N = Math.max(0, Math.floor(lot.pieces));
src/lib/qa/qapParams.ts:132:      return Math.max(lot.marks, N ? 1 : 0);
src/lib/qa/qapParams.ts:134:      return Math.max(1, lot.sections ?? 1) * n;
src/lib/qa/qapParams.ts:338:// ------------------------------------------------------------------ scope / lots
src/lib/qa/qapParams.ts:340:/** Lot types a line may be recorded against: its own lot type, plus the whole order (mark-wise). */
src/lib/qa/qapParams.ts:341:export function lotTypesFor(line: Pick<QapLineDef, 'lotType'>): QaLotType[] {
src/lib/qa/qapParams.ts:342:  const own = line.lotType as QaLotType;
src/lib/qa/qapParams.ts:348:  lotType: string;
src/lib/qa/qapParams.ts:349:  lotId: number | null;
src/lib/qa/qapParams.ts:356:export interface CounterLot {
src/lib/qa/qapParams.ts:357:  lotType: QaLotType;
src/lib/qa/qapParams.ts:366:  lotType: QaLotType;
src/lib/qa/qapParams.ts:367:  lotId: number;
src/lib/qa/qapParams.ts:368:  lotLabel: string;
src/lib/qa/qapParams.ts:374:/** Done records for a line on a lot: events on the lot + whole-order events whose mark is in the lot. */
src/lib/qa/qapParams.ts:375:export function doneOn(sl: string, lot: CounterLot, events: EventFact[]): { done: number; failed: number } {
src/lib/qa/qapParams.ts:376:  const marks = new Set(lot.marks.map((m) => m.toUpperCase()));
src/lib/qa/qapParams.ts:381:    const onLot = e.lotType === lot.lotType && e.lotId === lot.id;
src/lib/qa/qapParams.ts:382:    const viaMark = e.lotType === 'ORDER' && !!e.markNo && marks.has(e.markNo.toUpperCase());
src/lib/qa/qapParams.ts:383:    if (!onLot && !viaMark) continue;
src/lib/qa/qapParams.ts:390:export function lineCounters(lines: Pick<QapLineDef, 'sl' | 'lotType' | 'samplingBasis' | 'samplingMin'>[], lots: CounterLot[], events: EventFact[], pct: number): LineCount
src/lib/qa/qapParams.ts:393:    if (line.samplingBasis === 'NONE' || line.lotType === 'ORDER') continue;
src/lib/qa/qapParams.ts:394:    for (const lot of lots.filter((l) => l.lotType === line.lotType)) {
src/lib/qa/qapParams.ts:395:      const required = requiredCount(String(line.samplingBasis), line.samplingMin, { pieces: lot.pieces, marks: lot.marks.length }, pct);
src/lib/qa/qapParams.ts:397:      const { done, failed } = doneOn(line.sl, lot, events);
src/lib/qa/qapParams.ts:398:      out.push({ sl: line.sl, lotType: lot.lotType, lotId: lot.id, lotLabel: lot.label, required, done, failed });
src/lib/qa/qapStage.ts:3:// production / fab lot, galvanising receive) and each line's status on the lot in hand.
src/lib/qa/qapStage.ts:4:import type { QaLotType } from './forms';
src/lib/qa/qapStage.ts:15:type StageLine = Pick<QapLineDef, 'appStage' | 'lotType'>;
src/lib/qa/qapStage.ts:20: * - RECEIPT: lines recorded per RM lot, and receipt-stage lines recorded on the whole order (consumable batches).
src/lib/qa/qapStage.ts:21: * - FABRICATION: production-stage lines (QAP stages 2–4) recorded per fab lot or on the order (piece / joint / mark).
src/lib/qa/qapStage.ts:22: * - GALVANIZING: galvanizing-stage lines and every line recorded per galv lot (zinc coating thickness etc.).
src/lib/qa/qapStage.ts:25:  const lot = String(line.lotType);
src/lib/qa/qapStage.ts:26:  if (stage === 'RECEIPT') return lot === 'RM_LOT' || (lot === 'ORDER' && has(line, 'RECEIPT'));
src/lib/qa/qapStage.ts:27:  if (stage === 'FABRICATION') return has(line, 'PRODUCTION') && (lot === 'FAB_LOT' || lot === 'ORDER');
src/lib/qa/qapStage.ts:28:  return lot === 'GALV_LOT' || has(line, 'GALVANIZING');
src/lib/qa/qapStage.ts:35:/** Lot type a work screen's lot is recorded as. */
src/lib/qa/qapStage.ts:36:export const STAGE_LOT_TYPE: Record<QapWorkStage, QaLotType> = { RECEIPT: 'RM_LOT', FABRICATION: 'FAB_LOT', GALVANIZING: 'GALV_LOT' };
src/lib/qa/qapStage.ts:42:  lotType: string;
src/lib/qa/qapStage.ts:43:  lotId: number | null;
src/lib/qa/qapStage.ts:60: * Status of a line on the lot in hand (or the whole order when no lot): out of limit when a live record
src/lib/qa/qapStage.ts:62: * counter), else OK. Whole-order records count on a lot when their mark is in the lot.
src/lib/qa/qapStage.ts:65:  line: Pick<QapLineDef, 'sl' | 'lotType'>,
src/lib/qa/qapStage.ts:66:  counters: Pick<LineCounter, 'sl' | 'lotType' | 'lotId' | 'done' | 'required' | 'failed'>[],
src/lib/qa/qapStage.ts:68:  lot: { lotType: QaLotType; id: number; marks?: string[] } | null,
src/lib/qa/qapStage.ts:70:  const marks = new Set((lot?.marks ?? []).map((m) => m.toUpperCase()));
src/lib/qa/qapStage.ts:73:    lot && line.lotType === lot.lotType
src/lib/qa/qapStage.ts:74:      ? live.filter((e) => (e.lotType === lot.lotType && e.lotId === lot.id) || (e.lotType === 'ORDER' && !!e.markNo && marks.has(e.markNo.toUpperCase())))
src/lib/qa/qapStage.ts:77:  const cs = counters.filter((c) => c.sl === line.sl && (!lot || line.lotType !== lot.lotType || (c.lotType === lot.lotType && c.lotId === lot.id)));
src/lib/qap/annexureB.ts:72:        'Every inspection is recorded in the Ceebuild app against the supply it covers (order, PO item, BOM mark / part, RM lot, fabrication lot, galvanizing lot, consignme
src/lib/qap/rules.ts:98:  lotType: string;
src/lib/qap/rules.ts:99:  lotId: number | null;
src/lib/qap/rules.ts:111:  return withFile.some((r) => r.lotType === 'ORDER' || (r.lotType === 'CONSIGNMENT' && r.lotId === dispatchId));
src/lib/register/draftBomDb.ts:2:// length), the planning lots added up, the BOM checks run, and every register line linked to its piece (flag
src/lib/register/draftBomDb.ts:17:/** The register line fields the draft BOM needs (a Prisma registerLine with its lot's planning no.). */
src/lib/register/draftBomDb.ts:34:  lot: { planningNo: string };
src/lib/register/draftBomDb.ts:59:      reqKg: n(l.reqKg), rmKgPerM: n(l.rmKgPerM), unitWtKg: n(l.unitWtKg), flags: l.flags, planningNo: l.lot.planningNo,
src/lib/register/draftBomDb.ts:80:      const issues = [flags[i].issues, p.splitUnclear ? 'Qty split between POs unclear (Samrat to confirm): that lot is not in the total' : null].filter(Boolean).join
src/lib/register/transform.ts:173:export interface RegisterLot {
src/lib/register/transform.ts:197:  lot: RegisterLot;
src/lib/register/transform.ts:309:    // An exact copy of an earlier row (same cells up to the RM columns) is a duplicate, not a second lot.
src/lib/register/transform.ts:404:        lot: {
src/lib/register/transform.ts:534: * lots of the mark are added up. Rows whose multi-PO split is unclear add no qty (flagged instead).
src/lib/registers/dispatchTrace.ts:3: * incoming supplier invoices (receipt lots) for order cost tracking. Pure.
src/lib/registers/dispatchTrace.ts:6: * from the accepted receipt lots first-in-first-out (oldest receipt first, each lot used once across all dispatches
src/lib/registers/dispatchTrace.ts:67:export interface ReceiptLotRow {
src/lib/registers/dispatchTrace.ts:68:  lotId: number;
src/lib/registers/dispatchTrace.ts:90:  from: { lotId: number; receiptNo: string; supplier: string | null; invoiceNo: string | null; rate: number | null; kg: number }[];
src/lib/registers/dispatchTrace.ts:91:  /** kg not covered by any receipt lot (stock / old stock / not received in the app). */
src/lib/registers/dispatchTrace.ts:93:  /** Rs of the covered kg at the supplier invoice rates; null when a lot used has no invoice rate. */
src/lib/registers/dispatchTrace.ts:125:export function traceBack(dispatches: DispatchRow[], lots: ReceiptLotRow[]): TraceLine[] {
src/lib/registers/dispatchTrace.ts:126:  const pool = new Map<string, { lot: ReceiptLotRow; left: number }[]>();
src/lib/registers/dispatchTrace.ts:127:  for (const l of [...lots].sort((a, b) => a.receiptDate.localeCompare(b.receiptDate) || a.lotId - b.lotId)) {
src/lib/registers/dispatchTrace.ts:129:    pool.set(k, [...(pool.get(k) ?? []), { lot: l, left: l.kg }]);
src/lib/registers/dispatchTrace.ts:143:        from.push({ lotId: p.lot.lotId, receiptNo: p.lot.receiptNo, supplier: p.lot.supplier, invoiceNo: p.lot.invoiceNo, rate: p.lot.invoiceRate, kg: r3(take) }
src/lib/registers/galvLots.ts:1:// Galvanising lots and zinc (Puja / Satya 01-12-2026, mail "Galvanising rates"). Pure logic, no DB.
src/lib/registers/galvLots.ts:3:// A lot = one OUT challan (black material sent). It can come back in several IN challans (trips), and one
src/lib/registers/galvLots.ts:4:// trip can carry material of several lots, so IN challans are linked to OUT challans (galv_lot_links) with
src/lib/registers/galvLots.ts:9://                        length, Costing Master GALV_ZINC_PCT or the % typed on the lot)
src/lib/registers/galvLots.ts:26:export type LotStatus = 'AT_GALVANISER' | 'PART_RETURNED' | 'RETURNED' | 'OVER_RETURNED';
src/lib/registers/galvLots.ts:27:export const LOT_STATUS_LABEL: Record<LotStatus, string> = {
src/lib/registers/galvLots.ts:45:  status: LotStatus;
src/lib/registers/galvLots.ts:48:/** Figures of one lot (OUT challan) from its links. */
src/lib/registers/galvLots.ts:56:  const status: LotStatus =
src/lib/registers/galvLots.ts:83:  if (out.direction !== 'OUT') p.push('The lot must be an OUT challan.');
src/lib/registers/galvLots.ts:85:  if (out.partyKey && inn.partyKey && out.partyKey !== inn.partyKey) p.push('The IN challan is from a different galvaniser than the lot.');
src/lib/registers/galvLots.ts:91:    p.push(`Black returned would be ${r3(out.linkedBlackKg + input.blackKg)} kg, above the ${r3(out.blackSentKg)} kg sent on the lot.`);
src/lib/registers/galvLots.ts:97:export interface OpenLot {
src/lib/registers/galvLots.ts:105: * Proposal: spread an IN challan's galvanised kg over the galvaniser's open lots, oldest first
src/lib/registers/galvLots.ts:106: * (black = galv / (1 + zinc %)), each lot up to its balance. Only a proposal – the user edits it.
src/lib/registers/galvLots.ts:108:export function proposeSplit(galvKg: number, lots: OpenLot[]): { outId: number; blackKg: number; galvKg: number }[] {
src/lib/registers/galvLots.ts:111:  for (const l of lots) {
src/lib/registers/galvLots.ts:131: * differ, the % must be typed on the lot (null + note).
src/lib/registers/galvLots.ts:151:  return { pct: null, note: `Zinc % differs by item (${vals.join(' / ')} %) – enter it on the lot` };
src/lib/registers/galvLots.ts:154:export interface GalvaniserLot {
src/lib/registers/galvLots.ts:168:  lots: number;
src/lib/registers/galvLots.ts:169:  openLots: number;
src/lib/registers/galvLots.ts:176:  /** Lots without a contract zinc % (their zinc requirement is not counted). */
src/lib/registers/galvLots.ts:183:  /** Weighted average contract % over lots with a %. */
src/lib/registers/galvLots.ts:187:/** Per galvaniser: black due and zinc due from the lots and the zinc issued. */
src/lib/registers/galvLots.ts:188:export function galvaniserBalances(lots: GalvaniserLot[], issues: ZincIssueFig[], names: Map<number, string> = new Map()): GalvaniserBalance[] {
src/lib/registers/galvLots.ts:196:        partyId: id, party: name, lots: 0, openLots: 0, blackSentKg: 0, blackReturnedKg: 0, galvReceivedKg: 0, blackDueKg: 0,
src/lib/registers/galvLots.ts:204:  for (const l of lots) {
src/lib/registers/galvLots.ts:207:    b.lots++;
src/lib/registers/galvLots.ts:208:    if (f.status === 'AT_GALVANISER' || f.status === 'PART_RETURNED') b.openLots++;
src/lib/rm/lotAllocate.ts:1:// Received lot -> orders (Puja 06-12-2026, Aanchal 4-5 Dec receipts: one truck carries indented material for several
src/lib/rm/lotAllocate.ts:2:// orders, but every lot sat on one order). Pure: the server (src/modules/rm/server/lotAllocations.ts) loads the inputs.
src/lib/rm/lotAllocate.ts:4:// Each lot's bars go, in order:
src/lib/rm/lotAllocate.ts:5://   (a) INDENT   – the order of the lot's indent (PO) line, up to that line's open bars; a lot without an indent line
src/lib/rm/lotAllocate.ts:10:// Simple on purpose: by kg and whole bars per section. Longer lots are allocated first, and an order whose shortest open
src/lib/rm/lotAllocate.ts:11:// piece is longer than the bar is not served by that lot.
src/lib/rm/lotAllocate.ts:15:export interface AllocLot {
src/lib/rm/lotAllocate.ts:16:  lotId: number;
src/lib/rm/lotAllocate.ts:21:  /** kg of one bar (standard); 0 / unknown = no PRIORITY step for this lot. */
src/lib/rm/lotAllocate.ts:32:  /** Open kg = BOM − cut − reserved − already allocated from other lots. */
src/lib/rm/lotAllocate.ts:43:  lotId: number;
src/lib/rm/lotAllocate.ts:52:  /** Open bars per indent line (ordered − already allocated to the line's order from other lots). */
src/lib/rm/lotAllocate.ts:54:  /** Orders whose demand is known (Correct BOM); a lot's receipt order outside it keeps the lot (no indent line). */
src/lib/rm/lotAllocate.ts:64:/** Allocate every lot; returns the shares (bars of each lot add up to its bars). Inputs are not changed. */
src/lib/rm/lotAllocate.ts:65:export function allocateLots(lots: AllocLot[], demand: AllocDemand[], opts: AllocOptions): AllocShare[] {
src/lib/rm/lotAllocate.ts:70:  const ordered = [...lots].sort((a, b) => b.lengthMm - a.lengthMm || a.lotId - b.lotId);
src/lib/rm/lotAllocate.ts:71:  for (const lot of ordered) {
src/lib/rm/lotAllocate.ts:72:    let left = Math.max(0, Math.floor(lot.bars));
src/lib/rm/lotAllocate.ts:73:    const kgb = lot.kgPerBar > 0 ? lot.kgPerBar : 0;
src/lib/rm/lotAllocate.ts:78:      const s = shares.get(key) ?? { lotId: lot.lotId, orderId, indentLineId: basis === 'INDENT' ? lot.indentLineId : null, bars: 0, kg: 0, basis };
src/lib/rm/lotAllocate.ts:84:        const d = open.get(`${orderId}|${lot.sectionKey}`);
src/lib/rm/lotAllocate.ts:89:    if (lot.indentLineId !== null && lot.indentOrderId !== null) {
src/lib/rm/lotAllocate.ts:90:      const lo = lineOpen.get(lot.indentLineId) ?? 0;
src/lib/rm/lotAllocate.ts:92:      give(lot.indentOrderId, n, 'INDENT');
src/lib/rm/lotAllocate.ts:93:      lineOpen.set(lot.indentLineId, lo - n);
src/lib/rm/lotAllocate.ts:94:    } else if (lot.indentLineId === null) {
src/lib/rm/lotAllocate.ts:96:      if (!opts.knownOrders.has(lot.receiptOrderId)) give(lot.receiptOrderId, left, 'INDENT');
src/lib/rm/lotAllocate.ts:98:        const d = open.get(`${lot.receiptOrderId}|${lot.sectionKey}`);
src/lib/rm/lotAllocate.ts:99:        if (d && d.openKg > 1e-6 && (d.minPieceMm === null || d.minPieceMm <= lot.lengthMm)) give(lot.receiptOrderId, Math.min(left, Math.ceil(d.openKg / kgb - 1e-9)), 'IN
src/lib/rm/lotAllocate.ts:104:      const cands = sortDemand([...open.values()].filter((d) => d.sectionKey === lot.sectionKey && d.openKg > 1e-6 && (d.minPieceMm === null || d.minPieceMm <= lot.length
src/lib/rm/lotAllocate.ts:117:/** Same shares (order + bars + basis per lot), ignoring row order – used to skip a write when nothing changed. */
src/lib/rm/lotAllocate.ts:123:/** Manual re-allocation check: whole bars, no negative share, one row per order, total = the lot's bars. */
src/lib/rm/lotAllocate.ts:124:export function checkManualShares(lotBars: number, shares: { orderId: number | null; bars: number }[]): string | null {
src/lib/rm/lotAllocate.ts:135:  if (total !== lotBars) return `The shares add up to ${total} bars; the lot has ${lotBars}.`;
src/lib/rm/lotAllocate.ts:139:/** Short reason for a lot left pending because the mapping could not run (shown as "Pending – …"). */
src/lib/rm/rolling.ts:87: * second lot). null = no plan row – the line stays "Pending".
src/lib/rm/supplyLength.ts:38:/** Text of a lot's length state: "Over length +300 mm" / "Short −15 mm" / "OK (+14 mm)". */
src/lib/rm/supplyLength.ts:45:/** Offcut of an over-length lot (excess over the ordered length): metres and standard kg. */
src/lib/rules/puja0412.ts:12:  /** Rate the current order is charged (₹/kg): the lower of today's cost and the lot's old PO rate. */
src/lib/rules/puja0412.ts:15:  /** Old PO rate higher: (old − today) × kg, booked as scrap cost on the order AND indent the lot was first bought for. */
src/lib/rules/puja0412.ts:22: * R51: a lot bought for another order (or free) put on a card of an order with no indent line for it.
src/lib/satya/stockCheck.ts:5: *   ON_ORDER – received steel on orders not yet cut (accepted lots − bars taken by cutting; counted physically)
src/lib/stores/entryDelete.ts:4: * Stores entries (store stock rows = found / opening / offcut / spare bars in rm_store_stock, RM inward lots in
src/lib/stores/entryDelete.ts:5: * rm_receipt_lots) and factory production entries (production_entry) are never deleted outright:
src/lib/stores/entryDelete.ts:20:export const ENTRY_TABLE: Record<EntryKind, string> = { STORE_STOCK: 'rm_store_stock', RM_LOT: 'rm_receipt_lots', PROD_ENTRY: 'production_entry' };
src/lib/stores/entryDelete.ts:21:export const ENTRY_LABEL: Record<EntryKind, string> = { STORE_STOCK: 'Store stock entry', RM_LOT: 'RM inward lot', PROD_ENTRY: 'Production entry' };
src/lib/stores/galv.ts:1:// Galvanising challan details (Puja 01-12-2026, spec 7B "Galvanising"). Extends src/lib/registers/galvLots.ts.
src/lib/stores/galv.ts:130:// IS 2500 (Part 1) / ISO 2859-1 general inspection level II: lot size -> sample size code letter -> n.
src/lib/stores/galv.ts:131:const IS2500_L2: [maxLot: number, n: number][] = [
src/lib/stores/galv.ts:134:/** Sample size for a lot (IS 2500 Pt 1, level II); never more than the lot. */
src/lib/stores/galv.ts:135:export function sampleSize(lotPcs: number): number {
src/lib/stores/galv.ts:136:  if (lotPcs <= 0) return 0;
src/lib/stores/galv.ts:137:  const n = IS2500_L2.find(([max]) => lotPcs <= max)![1];
src/lib/stores/galv.ts:138:  return Math.min(n, lotPcs);
src/lib/stores/galvDrill.ts:4://  Step 1  pick the open lot (OUT challan, lot no. G-nn) and the galvaniser's IN challan.
src/lib/stores/galvDrill.ts:10://          and lot link (addLotLink) – no business logic is duplicated here.
src/lib/stores/galvDrill.ts:113:      errors.push(`${key}: not on this lot – only what was sent can be received.`);
src/lib/stores/galvDrill.ts:168: * Step 3: received galv kg vs black kg of the received pieces. Norm % = the lot's contract zinc % if typed,
src/lib/stores/galvDrill.ts:221: * Step 4: Accept = every piece still at the galvaniser on this lot came back; Short = fewer (reason needed,
src/lib/stores/galvDrill.ts:222: * the rest stays as balance – piece short / lot shortage); Reject = the pieces are refused (reason needed,
src/lib/stores/inward.ts:5://  - No rejection at the factory: the factory only records what came; a lot the auto-mapping would reject is
src/lib/stores/inward.ts:104:export function vendorMessagesFor(lots: { orderedLengthMm: number; measuredLengthMm: number }[], tolPlusMaxMm: number): { receiptNote: true; complaint: boolean; outOfTol: 
src/lib/stores/inward.ts:105:  const outOfTol = lots.filter((l) => lengthVsTolerance(l.orderedLengthMm, l.measuredLengthMm, tolPlusMaxMm) !== 'OK').length;
src/lib/stores/inward.ts:127:/** Standard weight of a lot: measured length (m) × nos × kg/m (section master); null without kg/m. */
src/lib/stores/inward.ts:128:export function standardLotKg(lengthMm: number, nos: number, kgPerM: number | null | undefined): number | null {
src/lib/stores/inward.ts:134: * Lot kg rule (Puja 06-12-2026, "Weights are standard, never typed"): the lot kg is the standard kg; a typed
src/lib/stores/inward.ts:136: * lot kg (nothing better known) and is flagged by the caller.
src/lib/stores/inward.ts:139:  const std = standardLotKg(o.lengthMm, o.nos, o.kgPerM);
src/lib/stores/inward.ts:159:/** Typed (weighed) weight of a lot against its standard weight; outside ±limitPct = not usable. */
src/lib/stores/inward.ts:161:  const std = standardLotKg(o.lengthMm, o.nos, o.kgPerM);
src/lib/stores/inward.ts:171:/** Kg shown for a lot (receipt note, checks): the weighed kg when plausible, else the standard kg. */
src/lib/stores/inward.ts:220:/** Lots the factory may not reject: a REJECTED (auto) decision becomes "Proposed reject – Puja decides". */
src/lib/stores/inward.ts:282:    // Actual weight of the row (user 05-12-2026: recorded at incoming) split over its lots by pieces; else standard.
src/lib/stores/receiptImport.ts:22:  lotNo: string | null;
src/lib/stores/receiptImport.ts:39:  ['lotNo', /^(lot|lot\s*no\.?|heat|heat\s*no\.?|lot\s*\/\s*heat)$/i],
src/lib/stores/receiptImport.ts:106:  if (hi < 0) throw new Error('Header row not found – the sheet needs at least the columns "Item" and "Qty" (also: Date, Type, Vendor, Invoice no, Rate, Size, Gra
src/lib/stores/receiptImport.ts:131:      lotNo: txt(get('lotNo')),
src/lib/stores/tc.ts:7://  - Client internal TC (ITC) may be printed for an order only when every heat of its lots is clear.
src/lib/stores/tc.ts:62:/** Client ITC allowed only when there is at least one heat and every heat is clear and every lot has a heat. */
src/lib/stores/tc.ts:65:  if (lotsWithoutHeat > 0) return { allowed: false, reason: `${lotsWithoutHeat} lot(s) without a heat no.` };
src/lib/stores/trace.ts:5://  - Every stock lot (rm_store_stock row / receipt lot) gets a grade:
src/lib/stores/trace.ts:7://      B  purchase reference but TC missing / heat not clear, or not yet physically verified (the 6 known lots)
src/lib/stores/trace.ts:10://  - "Physical verification pending" flag until a stock take counts the lot.
src/lib/stores/trace.ts:14:export function gradeLot(o: { hasPurchaseRef: boolean; hasTc: boolean; heatsClear: boolean; physicallyVerified: boolean }): { grade: Grade; reasons: string[] } {
src/lib/stores/zincNorm.ts:6://    kept on the lot (snapshot) so later changes never alter old lots.
src/lib/stores/zincNorm.ts:85:/** Zinc lying with the galvaniser, unadjusted = issued so far − required on its lots (never below 0 shown as due). */
src/lib/stores/zincNorm.ts:92:/** Actual pick-up on an IN against the lot: (galv − black) / black %. */
src/lib/tmpl/qcPdf.ts:3:// and RM lots (heat, TC route, grade, chemical, mechanical, status). Internal QC document of Ceebuild.
src/lib/tmpl/qcPdf.ts:14:  lots: (string | number)[][];
src/lib/tmpl/qcPdf.ts:18:export const QC_LOTS_HEAD = ['RM lot/heat', 'TC route', 'Grade', 'Chemical', 'Mechanical', 'Status'];
src/lib/tmpl/qcPdf.ts:42:    page.drawText(safeText(`Generated ${d.generatedAt} IST from the app (checks, NCRs, RM lots). Internal QC document.`), { x: M, y: y - 30, size: 8, font, color: rgb(0.35, 0.
src/lib/tmpl/qcPdf.ts:94:  table('RM lots', QC_LOTS_HEAD, d.lots, [16, 16, 8, 26, 22, 12]);
src/lib/tmpl/rules.ts:6:// ---------------------------------------------------------------- FAC-01 galvanising lot G-nn series
src/lib/tmpl/rules.ts:9:export function formatLotNo(prefix: string, seq: number): string {
src/lib/tmpl/rules.ts:14: * Lot nos for OUT challans without one, in challan date / id order, continuing after the highest existing
src/lib/tmpl/rules.ts:17:export function assignLotNos(
src/lib/tmpl/rules.ts:22:): { challanId: number; seq: number; lotNo: string }[] {
src/lib/tmpl/rules.ts:30:      return { challanId: c.id, seq, lotNo: formatLotNo(prefix, seq) };
src/lib/tmpl/rules.ts:51: * "no mark" (they cannot be checked against a fab-lot release).
src/lib/tmpl/rules.ts:95: * Heat nos for receipt lots that have none, from the TC heats (AI read or typed): a heat whose section
src/lib/tmpl/rules.ts:96: * matches the lot's section label / key, else the only heat on the TC. A lot whose section matches several
src/lib/tmpl/rules.ts:99:export function heatsForLots(
src/lib/tmpl/rules.ts:100:  lots: { id: number; heatNo: string | null; sectionLabel: string | null; sectionKey: string }[],
src/lib/tmpl/rules.ts:102:): { lotId: number; heatNo: string; how: 'SECTION' | 'ONLY_HEAT' }[] {
src/lib/tmpl/rules.ts:103:  const out: { lotId: number; heatNo: string; how: 'SECTION' | 'ONLY_HEAT' }[] = [];
src/lib/tmpl/rules.ts:105:  for (const l of lots) {
src/lib/tmpl/rules.ts:110:    if (uniq.length === 1) out.push({ lotId: l.id, heatNo: uniq[0], how: 'SECTION' });
src/lib/tmpl/rules.ts:111:    else if (!uniq.length && new Set(hs.map((h) => h.heatNo)).size === 1) out.push({ lotId: l.id, heatNo: hs[0].heatNo, how: 'ONLY_HEAT' });
src/lib/ui/factoryScreens.ts:22:      'Total stock tile = all steel in kg / MT (and Rs lakh at the lot purchase rate for money roles).',
src/lib/ui/factoryScreens.ts:62:      'Tiles: checks due / done, NCRs open, TO BE ARRANGED flags, lots awaiting 4.1 release, ready for inspection offer.',
src/lib/ui/factoryScreens.ts:63:      'Pick an order to see its compliance view (flags lot-wise, hold points 4.1 / 7.1, fab-lot release, records) and its RM lots with TC route and grade.',
src/lib/ui/factoryScreens.ts:98:      'Out: a lot (OUT challan) is made from items cleared at hold point 4.1 – orders, items, pcs, black weight (weighbridge slip), zinc issued (zinc norm by thicknes
src/lib/ui/factoryScreens.ts:99:      'In: select the lot, then section type → size → length or search by mark; enter pcs received (sent vs received shown) and the galvanised weight.',
src/lib/ui/factoryScreens.ts:146:      'Record the sale against the lot.',
src/lib/ui/factoryScreens.ts:158:      'Lot-wise test manual (EN / HI / BN, read aloud) is linked from this page.',
src/lib/ui/hubNav.ts:62:    T('Puja decides (lots)', '/factory/rm-inward?tab=reviews'),
src/lib/ui/hubNav.ts:185:  // picker, lot by lot with sampling); the 6 stock views are one Stock page with filters; Part validation + Part
src/lib/ui/hubNav.ts:196:      L('Stage entry', '/receive?home=production', ['Production entry', 'Cutting', 'Holing / punching', 'Punching', 'Drilling', 'Bending', 'Welding / assembly', 'Annealing', '
src/lib/ui/hubNav.ts:267:  // QC (Puja 06-12-2026): "Lot sampling / stage inspection" first – QC logs against the same lots the factory enters
src/lib/ui/hubNav.ts:271:      L('Lot sampling / stage inspection', '/factory/qc', ['QC (order-wise)', 'Stage inspection', 'First piece', 'Sample check', 'Lot sampling']),
src/lib/ui/hubNav.ts:275:      L('Lot test manual', '/factory/lot-test-manual', ['Lot Test Manual']),
src/lib/ui/hubNav.ts:291:    // QC (order-wise) = "Lot sampling / stage inspection" at the top of Tests & lab (Puja 06-12-2026).
src/lib/ui/menuAccess.ts:28:  quality: ['/quality', '/factory/lab', '/factory/lot-test-manual', '/production/qa-checks', '/production/ncr', '/production/instruments', '/inspection'],
src/lib/ui/rules.ts:14:  [3, 'Only client-scope items costed; N&B own line and margin', 'Done', 'src/lib/costing/calc.ts (NB_RATE lot rule)'],
src/lib/ui/rules.ts:33:  [22, 'QC, ITR, client ITC, F-13, instruments, test manual', 'Partly', '/quality · /quality/lab (F-09) · /factory/lot-test-manual · /qc-print (F-13). Pending – client ITC 
src/lib/ui/rules.ts:38:  [27, 'Quote complete sets; assume and include bolts', 'Partly', 'N&B lot costing (NB_SMALL_LOT_KG). Pending – bolts not added automatically when the enquiry omits them'],
src/lib/ui/rules.ts:76:  [65, 'Every production stage entry includes its quality check; the checks are consolidated per lot into an internal TC', 'Partly', 'Stage sample checks; internal TC from lab r
src/lib/ui/rules.ts:79:  [68, 'Galvanising in and out register for all orders: challans out, receipts back mark by mark, days out, weight gain, ITC-04', 'Done', '/execution/galvanising · src/lib/regi
src/lib/ui/rules.ts:84:  [73, 'For every approved indent the app picks the suppliers to send the enquiry to from previous purchases of each section', 'Partly', 'Supplier routing (Aanchal / Avirup / sm
src/lib/ui/rules.ts:97:  [86, 'Chemical and mechanical test record per heat checked against IS 2062 and linked to every production entry; no result = lot held from inspection and client ITC', 'Partly'
src/lib/ui/rules.ts:105:  [93, 'Short supply from a wrong indent: trace invoice → order → indent → BOM rev, compare with the approved drawing, create an Additional supply lot on the original ord
src/lib/ui/rules.ts:112:  [99, 'Every stage after cutting: lot entry with pcs, sample check, never more than the previous stage made; first-off gate (R15) checked', 'Done', '/production/stages · src/
src/lib/ui/rules.ts:113:  [100, 'Sample Not OK: NCR + lot held + rework entry; lot released only after a re-check', 'Partly', 'Auto NCR (src/lib/qa/limits.ts), /production/ncr, /factory/rework. Pendin
src/lib/ui/rules.ts:117:  [104, 'Stage sample checks rolled per lot into the internal TC (R65) and the inspection report (R67)', 'Partly', 'Internal TC feed from lab results. Pending – stage checks 
src/lib/ui/rules.ts:120:  [107, 'Galvanising weights by photo OCR at galv out / in (weight out, weight in, zinc pick-up per lot) and a flag for lots out too long (R68)', 'Partly', 'Galvanising copies 
src/lib/ui/rules.ts:121:  [108, 'Annealing (in-house) is a production stage: own stage tab and left-panel link, same lot entry (pcs, sample check, OK / Not OK), never more than the previous stage; in 
src/lib/ui/rules.ts:145:  [131, 'Unbilled dispatch: every OUT matched to a Tally invoice or return; unmatched lots amber / red with a Fix button. Tally delivery notes → orders (ref, app dispatch –
src/lib/ui/rules.ts:159:  [145, 'Galvanising lots: OUT challan = lot, IN linked with black / galv kg, actual zinc %, zinc due per galvaniser', 'Done', '/execution/galvanising · src/lib/registers/galv
src/lib/ui/rules.ts:165:  [151, 'Packing / weight list per inspection lot, DI or dispatch, mark-wise', 'Done', '/execution/packing · src/lib/packing.ts'],
src/lib/ui/rules.ts:169:  [155, 'One key per section everywhere (FT 75X40 = ISMC 75x40, FL 50X8 = Flat 50x8, L75X75X6 = ISA75X75X6); FT / FL decided by the section master; old stored keys re-keyed; se
src/lib/ui/rules.ts:175:  [161, "Entry-level delete with Admin approval: the maker (or head / Admin) requests the delete with a reason; nothing is deleted and the pcs / kg are on hold until Admin appr
src/lib/ui/templateF.ts:163:  /** Unit word after the count ("rows", "cards", "lots" …). */
src/lib/ui/tileInventory.ts:219:    ['Indents / Drafts / Issued MT / All open MT / Lots / Bars / Usable wt / Bars rejected', null, 'filter', 'totals of the table below'],
src/lib/ui/tileInventory.ts:220:    ['Short lots', null, 'filter'],
src/lib/ui/tileInventory.ts:251:    ['Receipt tab: receipts / bars / short lots / pieces', null, 'none', 'totals of the receipt lots right below (no link / heading yet)'],
src/lib/ui/tileInventory.ts:257:    ['Receipts / With discrepancy / Lots rejected / Debit value', '/drill/vendor-*?vendor=<id>', 'list', 'Back returns to the vendor'],
src/lib/ui/tileInventory.ts:269:    ['Out (MT)', null, 'none', 'kg of the lots that went out (backward profit); the ledger has no per-lot rows yet'],
src/lib/vendor/checks.ts:7://                      lot is REJECTED in totality (never individual bars); a short lot the
src/lib/vendor/checks.ts:9://                      with debit" (the lot's own debit note).
src/lib/vendor/checks.ts:42:  REJECTED: 'Rejected – whole size lot',
src/lib/vendor/checks.ts:68:export interface LotIn {
src/lib/vendor/checks.ts:78:  /** Decision of the auto-mapping (ACCEPTED_REPLANNED = short lot within the 2 % scrap rule). */
src/lib/vendor/checks.ts:80:  /** Debit note value of a re-planned short lot (auto-mapping). */
src/lib/vendor/checks.ts:82:  /** Typed weighbridge kg (rm_receipt_lots.weighed_kg; the lot kg is the standard kg). undefined = use wtKg (older callers). */
src/lib/vendor/checks.ts:112:  lotId: number | null;
src/lib/vendor/checks.ts:133:/** Weight of a lot: the weighed kg, else measured length x nos x kg/m. */
src/lib/vendor/checks.ts:134:export function lotKg(lot: Pick<LotIn, 'wtKg' | 'measuredLengthMm' | 'nos'>, kgPerM: number | null): number {
src/lib/vendor/checks.ts:135:  if (lot.wtKg !== null && lot.wtKg > 0) return lot.wtKg;
src/lib/vendor/checks.ts:136:  return kgPerM ? r3((lot.measuredLengthMm / 1000) * lot.nos * kgPerM) : 0;
src/lib/vendor/checks.ts:155:/** PO line a lot belongs to: the one chosen at entry, else same section + ordered length. */
src/lib/vendor/checks.ts:156:export function lineOf(lot: LotIn, lines: PoLineIn[]): PoLineIn | null {
src/lib/vendor/checks.ts:157:  if (lot.indentLineId) return lines.find((l) => l.id === lot.indentLineId) ?? null;
src/lib/vendor/checks.ts:158:  return lines.find((l) => l.sectionKey === lot.sectionKey && l.lengthMm === lot.orderedLengthMm) ?? null;
src/lib/vendor/checks.ts:165:export function runReceiptChecks(receipt: ReceiptIn, lots: LotIn[], lines: PoLineIn[], cfg: CheckConfig): CheckItem[] {
src/lib/vendor/checks.ts:167:  const base = (lot: LotIn | null, line: PoLineIn | null) => ({
src/lib/vendor/checks.ts:168:    lotId: lot?.id ?? null,
src/lib/vendor/checks.ts:170:    sectionLabel: lot?.sectionLabel ?? line?.sectionLabel ?? null,
src/lib/vendor/checks.ts:171:    orderedLengthMm: line?.lengthMm ?? lot?.orderedLengthMm ?? null,
src/lib/vendor/checks.ts:172:    receivedLengthMm: lot?.measuredLengthMm ?? null,
src/lib/vendor/checks.ts:174:    receivedQty: lot ? lot.nos : null,
src/lib/vendor/checks.ts:181:  for (const lot of lots) {
src/lib/vendor/checks.ts:182:    const line = lineOf(lot, lines);
src/lib/vendor/checks.ts:183:    const kgm = cfg.stdKgPerM[lot.sectionKey] ?? line?.kgPerM ?? null;
src/lib/vendor/checks.ts:184:    const kg = lotKg(lot, kgm);
src/lib/vendor/checks.ts:186:    const sectionOnPo = lines.some((l) => l.sectionKey === lot.sectionKey);
src/lib/vendor/checks.ts:187:    if ((line && line.sectionKey !== lot.sectionKey) || (!line && !sectionOnPo && lines.length)) {
src/lib/vendor/checks.ts:188:      out.push({ ...base(lot, line), code: 'SECTION', receivedKg: kg, discrepancy: `received ${lot.sectionLabel}${line ? `, PO line is ${line.sectionLabel}` : ' – sectio
src/lib/vendor/checks.ts:193:      if (lines.length) out.push({ ...base(lot, null), code: 'LENGTH_UNORDERED', receivedKg: kg, discrepancy: `${lot.measuredLengthMm} mm x ${lot.nos} nos – length ${lot
src/lib/vendor/checks.ts:196:    const diff = lot.measuredLengthMm - line.lengthMm;
src/lib/vendor/checks.ts:197:    const rejected = diff < 0 && lot.mappingDecision !== 'ACCEPTED_REPLANNED';
src/lib/vendor/checks.ts:198:    // A rejected size lot is not received against the order (it goes back).
src/lib/vendor/checks.ts:201:      thisReceipt.set(line.id, { nos: t.nos + lot.nos, kg: t.kg + kg });
src/lib/vendor/checks.ts:203:    // 1 below ordered: whole size lot rejected (re-planned short lot within 2 % scrap stays accepted with its debit).
src/lib/vendor/checks.ts:205:      const replanned = lot.mappingDecision === 'ACCEPTED_REPLANNED';
src/lib/vendor/checks.ts:207:        ...base(lot, line),
src/lib/vendor/checks.ts:210:        discrepancy: `${sign(diff)} mm on ${lot.nos} nos (received ${lot.measuredLengthMm} mm, ordered ${line.lengthMm} mm)`,
src/lib/vendor/checks.ts:212:        debit: replanned ? r2(lot.mappingDebit ?? 0) : 0,
src/lib/vendor/checks.ts:213:        debitWorking: replanned ? 'short lot re-planned within the scrap limit: debit note for the short length' : null,
src/lib/vendor/checks.ts:221:      const d = d20Debit({ excessMm: diff, nos: lot.nos, kgPerM: kgm ?? 0, scrapRate: cfg.scrapRate, rateDiff, kg });
src/lib/vendor/checks.ts:223:        ...base(lot, line),
src/lib/vendor/checks.ts:226:        discrepancy: `${sign(diff)} mm on ${lot.nos} nos (agreed tolerance +${cfg.tolPlusMm} mm${allowedOver > cfg.tolPlusMm ? ` over the ${cfg.stepMm} mm step` : ''}), ex
src/lib/vendor/checks.ts:232:      const d = d20Debit({ excessMm: 0, nos: lot.nos, kgPerM: kgm ?? 0, scrapRate: cfg.scrapRate, rateDiff: receipt.invoiceRate - line.ratePerKg, kg });
src/lib/vendor/checks.ts:233:      out.push({ ...base(lot, line), code: 'RATE_DIFF', receivedKg: kg, discrepancy: `invoice Rs ${receipt.invoiceRate}/kg vs PO Rs ${line.ratePerKg}/kg`, decision: 'ACCEP
src/lib/vendor/checks.ts:235:    // 6 underweight (needs a weighed lot).
src/lib/vendor/checks.ts:236:    const weighed = lot.weighedKg !== undefined ? lot.weighedKg : lot.wtKg;
src/lib/vendor/checks.ts:238:      const actual = weighed / ((lot.measuredLengthMm / 1000) * lot.nos);
src/lib/vendor/checks.ts:242:          ...base(lot, line),
src/lib/vendor/checks.ts:245:          orderedKg: r3((lot.measuredLengthMm / 1000) * lot.nos * kgm),
src/lib/vendor/checks.ts:274:      lotId: null,
src/lib/vendor/checks.ts:293:    out.push({ lotId: null, lineId: null, code: 'NO_MILL_TC', sectionLabel: null, orderedLengthMm: null, receivedLengthMm: null, orderedQty: null, receivedQty: null, order
src/lib/vendor/checks.ts:296:  const noted = (code: CheckCode, discrepancy: string): CheckItem => ({ lotId: null, lineId: null, code, sectionLabel: null, orderedLengthMm: null, receivedLengthMm: null,
src/lib/vendor/checks.ts:329:  lots: number;
src/lib/vendor/checks.ts:342:  const rejPct = s.lots ? (s.lotsRejected / s.lots) * 100 : 0;
src/lib/vendor/galvContract.ts:28:  /** One contract zinc % when every line agrees, else null (lot uses the Costing Master GALV_ZINC_PCT). */
src/lib/vendor/messages.ts:74:    'Rejection is per size lot in totality (never individual bars / pieces). Rejected lots are to be lifted and replaced at your cost.',
src/lib/vendor/supplyConditions.ts:8:  'Raw material test certificate (TC): a valid mill TC must come with every lot of material, without exception.',
src/lib/workflow/stages.ts:133:    what: 'Bars received are entered as lots (section, length, nos). The app maps them to the pieces needed and reserves them against the BOM. Mill TCs are attached.',
src/lib/workflow/stages.ts:136:      'Rejection is per size lot in total, never single bars.',
src/lib/workflow/stages.ts:137:      'Scrap limit for accepting a re-planned short lot is 2 %.',
src/lib/workflow/stages.ts:170:    what: 'Marks for galvanised finish go out on an OUT challan (a lot) and come back on IN challans. The app tracks black kg sent, returned and zinc picked up.',
src/lib/workflow/stages.ts:173:      'Hold point 4.1: the lot must be released before it goes out.',
src/lib/workflow/stages.ts:202:    what: 'A mark-wise packing / weight list is made per lot, DI or dispatch. Vehicles are arranged and the dispatch is recorded against the order.',
src/modules/accounts/server/billMatch.ts:8:import { galvOverview } from '@/modules/registers/server/galvLots';
src/modules/accounts/server/billMatch.ts:20://   galvaniser: OUT challans (lots) / IN links (black returned, galv received) / bill kg + amount; pick-up above
src/modules/accounts/server/billMatch.ts:21://   norm + allowance and shortages (lot closed = no return for recon_settings.jw_wait_days) are deducted;
src/modules/accounts/server/billMatch.ts:81:  // Index the galvanising lots by OUT challan and by IN challan no.
src/modules/accounts/server/billMatch.ts:82:  const lotByOut = new Map<string, (typeof galv.lots)[number][]>();
src/modules/accounts/server/billMatch.ts:83:  const linksByIn = new Map<string, { lot: (typeof galv.lots)[number]; link: (typeof galv.lots)[number]['links'][number] }[]>();
src/modules/accounts/server/billMatch.ts:84:  for (const l of galv.lots) {
src/modules/accounts/server/billMatch.ts:86:    for (const k of l.links) linksByIn.set(normRef(k.inChallanNo), [...(linksByIn.get(normRef(k.inChallanNo)) ?? []), { lot: l, link: k }]);
src/modules/accounts/server/billMatch.ts:175:    const outLots = refs.flatMap((c) => lotByOut.get(normRef(c)) ?? []);
src/modules/accounts/server/billMatch.ts:177:    const isGalv = /galv/i.test(g.process) || outLots.length > 0 || inLinks.length > 0;
src/modules/accounts/server/billMatch.ts:182:      // Lots behind the bill: OUT challans directly, else the lots of the IN challans (only those links).
src/modules/accounts/server/billMatch.ts:183:      const lots = new Map<number, (typeof galv.lots)[number]>();
src/modules/accounts/server/billMatch.ts:184:      outLots.forEach((l) => lots.set(l.id, l));
src/modules/accounts/server/billMatch.ts:185:      inLinks.forEach((x) => lots.set(x.lot.id, x.lot));
src/modules/accounts/server/billMatch.ts:189:      for (const l of lots.values()) blackSent += l.figures.blackSentKg;
src/modules/accounts/server/billMatch.ts:190:      if (outLots.length) for (const l of lots.values()) {
src/modules/accounts/server/billMatch.ts:198:      const pcts = [...lots.values()].map((l) => l.figures.contractZincPct).filter((p): p is number => p !== null);
src/modules/accounts/server/billMatch.ts:199:      const lastIn = [...lots.values()].flatMap((l) => l.links.map((k) => k.inDate)).sort().pop() ?? null;
src/modules/accounts/server/billMatch.ts:200:      const closed = outLots.length > 0 && [...lots.values()].every((l) => l.figures.status !== 'AT_GALVANISER') && !!lastIn && daysBetween(lastIn, t) > re
src/modules/accounts/server/billMatch.ts:201:      const pid = [...lots.values()][0]?.partyId ?? (await vendorId(g.party, g.gstin));
src/modules/accounts/server/billMatch.ts:208:      const ded = galvDeductions({ blackSentKg: outLots.length ? blackSent : blackRet, blackReturnedKg: blackRet, galvReceivedKg: galvRec, normPct: pcts.le
src/modules/accounts/server/billMatch.ts:210:      const m = matchJobBill({ receivedQty: Math.round(recv * 1000) / 1000, sentQty: outLots.length ? blackSent : null, billedQty: base.billedKg, billedAmo
src/modules/accounts/server/billMatch.ts:212:      if (!pcts.length && lots.size) m.notes.push('Contract zinc % not set on the lot / Costing Master – pick-up not checked');
src/modules/accounts/server/billMatch.ts:215:      if (!lots.size) m.notes.push(refs.length ? `Challan(s) ${refs.join(', ')} not found among galvanising challans` : siteTags.length ? `No challan no. o
src/modules/accounts/server/billMatch.ts:216:      rows.push({ ...base, ...extra, contractCheck: check, aboveContract: m.deductions.some((d) => d.code === 'RATE' && d.label === GI_ABOVE_LABEL), partyI
src/modules/accounts/server/detail.ts:260:/** Material lying at job workers: galvanising lots (black kg sent − returned) and outside job-work challans (pcs). */
src/modules/accounts/server/lcbg.ts:492:    const hit = dcc.find((r) => r.lotType === 'CONSIGNMENT' && r.lotId === b.dispatchId) ?? dcc.find((r) => r.lotType === 'ORDER');
src/modules/accounts/server/mapping.ts:13:// app's own cost items: indent -> PO -> inward, galvanising lots, contractor work, freight), Tally cost centre
src/modules/accounts/server/statChecks.ts:40:import { galvOverview } from '@/modules/registers/server/galvLots';
src/modules/accounts/server/statChecks.ts:394:  for (const l of galv.lots) {
src/modules/accounts/ui/PayablesDetail.tsx:178:              <Td>{m.kind === 'GALV' ? 'Galvanising lot' : 'Job work'}</Td>
src/modules/approvalRequests/server.ts:8:import { updateLot } from '@/modules/rm/server/receipts';
src/modules/approvalRequests/server.ts:64:  const refId = type === 'LOT_DECISION' ? Number(payload.lotId) : type === 'STOCK_SCRAP' || type === 'STOCK_ASSIGN' ? Number(payload.stockId) : type === 'ENTR
src/modules/approvalRequests/server.ts:65:  const refTable = type === 'ENTRY_DELETE' ? String(payload.refTable ?? '') || null : type === 'LOT_DECISION' ? 'rm_receipt_lots' : type === 'STOCK_ASSIGN' ? 
src/modules/approvalRequests/server.ts:93:      const r = await updateLot(Number(p.lotId), { decision: p.decision, remark: `Approved request: ${remark}`, debitNoteNo: p.debitNoteNo ?? undefined }, adm
src/modules/approvalRequests/server.ts:95:      return `Lot decision set to ${String(p.decision)}.`;
src/modules/approvalRequests/server.ts:163:      // R95: the proposal (earliest due) or the pick written in the remark: "bom:<id>", "lot:<id>" or "card:<id>".
src/modules/approvalRequests/server.ts:164:      const pick = remark.match(/\b(bom|lot|card)\s*:\s*(\d+)/i);
src/modules/approvalRequests/server.ts:165:      const kind = pick ? pick[1].toLowerCase() : Number(p.lotLineId) > 0 ? 'lot' : Number(p.bomLineId) > 0 ? 'bom' : Number(p.cardLineId) > 0 ? 'card' : nul
src/modules/approvalRequests/server.ts:166:      const id = pick ? Number(pick[2]) : Number(kind === 'lot' ? p.lotLineId : kind === 'bom' ? p.bomLineId : p.cardLineId);
src/modules/approvalRequests/server.ts:167:      if (!kind || !(id > 0)) throw new UserError('No proposal: write the pick in the remark – bom:<id>, lot:<id> or card:<id> (from the options listed).')
src/modules/approvalRequests/server.ts:169:      if (kind === 'lot') {
src/modules/approvalRequests/server.ts:170:        const { mapEntryToLot } = await import('@/modules/production/server/addlSupply');
src/modules/approvalRequests/server.ts:171:        return (await mapEntryToLot(entryId, id, `approved by ${admin.name}`, admin)).note;
src/modules/approvalRequests/ui/ApprovalRequestsPage.tsx:78:          Approvals that stay with Admin (Puja 28-11): RM lot rejection / acceptance above the scrap limit, use of &quot;Not to be cut&quot;
src/modules/assistant/server/chat.ts:179:  // @record mentions (BOT-01 "@record"): each @PO / @docket / @mark / @lot / @vendor / @card / @indent is
src/modules/assistant/server/records.ts:61:    case 'lot': {
src/modules/assistant/server/records.ts:62:      const byLot = await prisma.galvLotNo.findMany({ where: { lotNo: { equals: t, mode: 'insensitive' } }, select: { challanId: true, lotNo: true } });
src/modules/assistant/server/records.ts:64:        where: { direction: 'OUT', OR: [{ id: { in: byLot.map((x) => x.challanId) } }, { challanNo: { equals: t, mode: 'insensitive' } }] },
src/modules/assistant/server/records.ts:68:      const lots = new Map((await prisma.galvLotNo.findMany({ where: { challanId: { in: chs.map((c) => c.id) } } })).map((x) => [x.challanId, x.lotNo]));
src/modules/assistant/server/records.ts:69:      const rows = chs.map((c) => [lots.get(c.id) ?? '–', c.challanNo, d(c.challanDate), c.jobWorker, c.order.poNumber, n(c.blackWtKg, 1), c.lines.reduce((
src/modules/assistant/server/records.ts:70:      return card(m, ['Lot', 'OUT challan', 'Date', 'Galvaniser', 'PO', 'Black kg', 'Pcs'], rows, chs.length === 1 ? `/factory/galvanising/challans?id=${chs[
src/modules/assistant/server/records.ts:101:    const kinds: MentionKind[] = ['po', 'docket', 'mark', 'lot', 'vendor', 'card', 'indent'];
src/modules/assistant/server/records.ts:115:    case 'lot':
src/modules/assistant/server/records.ts:116:      return (await prisma.galvLotNo.findMany({ where: { lotNo: ci(t) }, take, orderBy: { seq: 'desc' } })).map((x) => ({ kind, term: x.lotNo, label: x.lotN
src/modules/assistant/ui/AssistantPanel.tsx:468:                      placeholder={ai ? 'Ask anything about the app data or documents… (@PO, @docket, @mark, @lot, @vendor)' : 'Type or speak a few wo
src/modules/bom/server/mutations.ts:327:  // Puja 06-12-2026: RM lots left "Pending – BOM draft" are mapped, allocated and reserved now (never blocks the confirm).
src/modules/cockpit/server/cockpit.ts:259:  // includeNoDue: a lot without a due date can still carry a revised date told to the client (Delivery risk card).
src/modules/cockpit/server/cockpit.ts:260:  const { risks: allLots, noDueDate } = await deliveriesAtRisk(fcfg, factory.avgDailyKg, galvTa, plan.diAlertDays, today, { includeNoDue: true }).catch((e) =>
src/modules/cockpit/server/cockpit.ts:265:  const risks = allLots.filter((r) => r.due);
src/modules/cockpit/server/cockpit.ts:266:  const readinessRiskP = readinessRiskCard(allLots, today).catch((e) => {
src/modules/cockpit/server/completionHistory.ts:76:/** The cockpit forecast for every open order / lot, including lots without a due date. */
src/modules/cockpit/server/completionHistory.ts:89:/** Scheduler job: one row per order / lot for today (re-runs the same day overwrite it). */
src/modules/cockpit/server/completionHistory.ts:90:export async function snapshotCompletionForecasts(): Promise<{ date: string; lots: number; orders: number; withReadiness: number }> {
src/modules/cockpit/server/completionHistory.ts:92:  const [lots, s] = await Promise.all([forecastLotsLive(today), getCompletionSettings()]);
src/modules/cockpit/server/completionHistory.ts:96:  for (const r of lots) {
src/modules/cockpit/server/completionHistory.ts:101:      lotLabel: r.lot,
src/modules/cockpit/server/completionHistory.ts:113:      where: { orderId_lotKey_snapDate: { orderId: r.orderId, lotKey: r.key, snapDate: snap } },
src/modules/cockpit/server/completionHistory.ts:114:      create: { orderId: r.orderId, lotKey: r.key, snapDate: snap, ...data },
src/modules/cockpit/server/completionHistory.ts:118:  return { date: today, lots: lots.length, orders: new Set(lots.map((l) => l.orderId)).size, withReadiness };
src/modules/cockpit/server/completionHistory.ts:125:  lotKey: string;
src/modules/cockpit/server/completionHistory.ts:126:  lotLabel: string | null;
src/modules/cockpit/server/completionHistory.ts:138:export interface CompletionLotView {
src/modules/cockpit/server/completionHistory.ts:139:  lotKey: string;
src/modules/cockpit/server/completionHistory.ts:140:  lot: string;
src/modules/cockpit/server/completionHistory.ts:147:  /** Latest revised date told to the client for this lot (or the Full PO). */
src/modules/cockpit/server/completionHistory.ts:156:  lots: CompletionLotView[];
src/modules/cockpit/server/completionHistory.ts:163:  lotKey: r.lotKey,
src/modules/cockpit/server/completionHistory.ts:164:  lotLabel: r.lotLabel,
src/modules/cockpit/server/completionHistory.ts:176:/** Latest told date per lot key (a Full PO entry `o<id>` covers every lot of the order). */
src/modules/cockpit/server/completionHistory.ts:177:function toldFor(revised: { orderId: number; lotKey: string; revisedDate: Date; informedOn: Date; id: number }[], orderId: number, lotKey: string): 
src/modules/cockpit/server/completionHistory.ts:179:    .filter((r) => r.orderId === orderId && (r.lotKey === lotKey || r.lotKey === `o${orderId}`))
src/modules/cockpit/server/completionHistory.ts:184:/** Keys (`risk.key`) of late lots whose revised date has been told to the client and still covers the forecast. */
src/modules/cockpit/server/completionHistory.ts:190:    select: { id: true, orderId: true, lotKey: true, revisedDate: true, informedOn: true },
src/modules/cockpit/server/completionHistory.ts:207:  for (const r of live) keys.set(r.key, r.lot);
src/modules/cockpit/server/completionHistory.ts:208:  for (const h of hist) if (!keys.has(h.lotKey)) keys.set(h.lotKey, h.lotLabel);
src/modules/cockpit/server/completionHistory.ts:209:  const lots: CompletionLotView[] = [];
src/modules/cockpit/server/completionHistory.ts:210:  for (const [lotKey, label] of keys) {
src/modules/cockpit/server/completionHistory.ts:211:    const cur = live.find((r) => r.key === lotKey);
src/modules/cockpit/server/completionHistory.ts:213:      .filter((h) => h.lotKey === lotKey)
src/modules/cockpit/server/completionHistory.ts:218:    const told = toldFor(revisedRows, orderId, lotKey);
src/modules/cockpit/server/completionHistory.ts:221:    lots.push({
src/modules/cockpit/server/completionHistory.ts:222:      lotKey,
src/modules/cockpit/server/completionHistory.ts:223:      lot: label,
src/modules/cockpit/server/completionHistory.ts:235:  lots.sort((a, b) => (a.lotKey.startsWith('o') ? -1 : 0) - (b.lotKey.startsWith('o') ? -1 : 0) || a.lot.localeCompare(b.lot));
src/modules/cockpit/server/completionHistory.ts:236:  return { today, lots, revised: revisedRows.map(toRevised), settings };
src/modules/cockpit/server/completionHistory.ts:262:  const lotKey = str(input.lotKey, 40) ?? `o${orderId}`;
src/modules/cockpit/server/completionHistory.ts:263:  if (!/^(o|di)\d+$/.test(lotKey)) throw new UserError('Unknown delivery lot.');
src/modules/cockpit/server/completionHistory.ts:265:  const cur = (await forecastLotsLive(today).catch(() => [])).find((r) => r.orderId === orderId && r.key === lotKey);
src/modules/cockpit/server/completionHistory.ts:270:        lotKey,
src/modules/cockpit/server/completionHistory.ts:271:        lotLabel: str(input.lotLabel, 80) ?? cur?.lot ?? (lotKey === `o${orderId}` ? 'Full PO' : null),
src/modules/cockpit/server/completionHistory.ts:289:        newValue: JSON.stringify({ orderId, lotKey, revisedDate: revised, informedOn, refMail: r.refMail, toldTo: r.toldTo }),
src/modules/cockpit/server/completionHistory.ts:313:  lot: string;
src/modules/cockpit/server/completionHistory.ts:316:/** Live projected readiness of an order (earliest lot with an inspection still to come). */
src/modules/cockpit/server/completionHistory.ts:319:  const [lots, s] = await Promise.all([forecastLotsLive(today).then((a) => a.filter((r) => r.orderId === orderId)), getCompletionSettings()]);
src/modules/cockpit/server/completionHistory.ts:322:  for (const r of lots) {
src/modules/cockpit/server/completionHistory.ts:324:    if (p && (!best || p.readyFrom < best.readyFrom)) best = { ...p, lot: r.lot };
src/modules/cockpit/server/completionHistory.ts:333: * to the client, else the due date), worst first. `lots` = the cockpit forecast incl. lots without due.
src/modules/cockpit/server/completionHistory.ts:335:export async function readinessRiskCard(lots: DeliveryRisk[], today = istToday()): Promise<ReadinessRiskRow[]> {
src/modules/cockpit/server/completionHistory.ts:336:  if (!lots.length) return [];
src/modules/cockpit/server/completionHistory.ts:340:      where: { orderId: { in: [...new Set(lots.map((r) => r.orderId))] }, deletedAt: null },
src/modules/cockpit/server/completionHistory.ts:341:      select: { id: true, orderId: true, lotKey: true, revisedDate: true, informedOn: true },
src/modules/cockpit/server/completionHistory.ts:344:  return readinessRisks(lots, (orderId, key) => toldFor(revised, orderId, key), today, readinessCfg(s));
src/modules/cockpit/server/deliveries.ts:51:  /** includeNoDue (completion history / inspection readiness, 02-12-2026 r3): also forecast lots without a due date (status grey). */
src/modules/cockpit/server/deliveries.ts:66:        (SELECT sum(coalesce(l.wt_kg, 0)) FROM rm_receipts rr JOIN rm_receipt_lots l ON l.receipt_id = rr.id
src/modules/cockpit/server/deliveries.ts:113:    const lots: { key: string; lot: string; due: string | null; kg: number }[] = [];
src/modules/cockpit/server/deliveries.ts:114:    if (r.due || !orderDis.length) lots.push({ key: `o${r.id}`, lot: 'Full PO', due: r.due ? ymd(r.due) : null, kg: balance });
src/modules/cockpit/server/deliveries.ts:115:    for (const x of orderDis) lots.push({ key: `di${x.id}`, lot: `DI ${x.di_no}`, due: addDays(ymd(x.di_date), diAlertDays), kg: Math.max(0, (x.wt_kg ?? 0)
src/modules/cockpit/server/deliveries.ts:117:    for (const lot of lots) {
src/modules/cockpit/server/deliveries.ts:118:      if (!lot.due) {
src/modules/cockpit/server/deliveries.ts:123:      const cap = (n: number) => (lot.lot === 'Full PO' ? n : Math.min(n, lot.kg));
src/modules/cockpit/server/deliveries.ts:127:          dueDate: lot.due,
src/modules/cockpit/server/deliveries.ts:132:          dispatchBalanceKg: ordered > 0 ? lot.kg : 1,
src/modules/cockpit/server/deliveries.ts:139:        key: `${lot.key}`,
src/modules/cockpit/server/deliveries.ts:143:        lot: lot.lot,
src/modules/cockpit/server/deliveries.ts:144:        due: lot.due,
src/modules/cockpit/server/digest.ts:53:  <td style="padding:4px 8px;border-bottom:1px solid #e2e8f0">${esc(r.lot)}</td>
src/modules/cockpit/server/digest.ts:85:${red.length ? `<table style="border-collapse:collapse;width:100%">${['Order', 'Lot', 'Due', 'Forecast', 'Slip (days)', 'Delaying stage'].map(th).join('')}${ris
src/modules/cockpit/server/digest.ts:100:    ...red.slice(0, 10).map((r) => `🔴 ${r.order} ${r.lot}: due ${fmtD(r.due)}, forecast ${fmtD(r.forecast)} (+${r.slipDays} d, ${r.stage ?? '–'})`),
src/modules/cockpit/server/extras.ts:75:  qa: { orderId: number; po: string; client: string | null; count: number; lots: { lot: string; items: string[] }[] }[];
src/modules/cockpit/server/extras.ts:85:  // Open orders with galvanised lots (marks ready for the next inspection offer).
src/modules/cockpit/server/extras.ts:94:      const { flags, lots } = await orderQaFlags(prisma, o.id);
src/modules/cockpit/server/extras.ts:95:      const b = qaOfferBlockers(flags, lots.galvLots.flatMap((l) => l.marks));
src/modules/cockpit/server/extras.ts:194:      detail: q.lots.slice(0, 4).map((l) => `${l.lot}: ${l.items.join(', ')}`).join('; ') + (q.lots.length > 4 ? ` (+${q.lots.length - 4} lots)` : ''),
src/modules/cockpit/server/factory.ts:32:/** Average galvanising turnaround (days) of past lots: first OUT to first IN per order. null = no lots yet. */
src/modules/cockpit/server/homeTiles.ts:103:    { key: 'stock', label: 'Stock last counted', at: stockLastCount, staleDays, href: '/receive?home=stock', note: 'physical count of store / lots / cut pie
src/modules/cockpit/server/panels.ts:43:  RM_SHORT_OPEN: { action: 'Decide short RM lot', button: 'Decide' },
src/modules/cockpit/server/panels.ts:370:      detail: `${r.lot}: forecast ${r.forecast} vs due ${r.due} (${r.slipDays} d late, ${r.stage ?? '–'})`,
src/modules/cockpit/types.ts:82:  lot: string;
src/modules/cockpit/ui/CockpitPage.tsx:314:      search={(r) => `${r.order} ${r.client} ${r.lot} ${r.stage}`}
src/modules/cockpit/ui/CockpitPage.tsx:319:          <th className={th}>Lot</th>
src/modules/cockpit/ui/CockpitPage.tsx:337:            <td className={td}>{r.lot}</td>
src/modules/cockpit/ui/CockpitPage.tsx:364:      subtitle="Committed = latest revised date told to the client, else the delivery due date. Projected = inspection readiness (RM date + factory lead, els
src/modules/cockpit/ui/CockpitPage.tsx:366:      search={(r) => `${r.order} ${r.client ?? ''} ${r.lot}`}
src/modules/cockpit/ui/CockpitPage.tsx:371:          <th className={th}>Lot</th>
src/modules/cockpit/ui/CockpitPage.tsx:387:            {r.lot}
src/modules/cockpit/ui/CockpitPage.tsx:388:            {r.lateLots > 1 && <div className="text-[11px] text-slate-500">{r.lateLots} lots late</div>}
src/modules/cockpit/ui/CompletionDateHistory.tsx:9:import type { CompletionLotView, OrderCompletionView } from '../server/completionHistory';
src/modules/cockpit/ui/CompletionDateHistory.tsx:17:function ShiftChart({ lot }: { lot: CompletionLotView }) {
src/modules/cockpit/ui/CompletionDateHistory.tsx:18:  const pts = lot.shifts;
src/modules/cockpit/ui/CompletionDateHistory.tsx:23:  const ys = [...pts.map((p) => t(p.forecastDate)), ...(lot.due ? [t(lot.due)] : [])];
src/modules/cockpit/ui/CompletionDateHistory.tsx:37:      {lot.due && <line x1={4} x2={W - 4} y1={Y(t(lot.due))} y2={Y(t(lot.due))} stroke="#94a3b8" strokeDasharray="4 3" />}
src/modules/cockpit/ui/CompletionDateHistory.tsx:49: * Order Overview (GAPS_m14 WP1): expected completion date per lot with its shift over time (daily
src/modules/cockpit/ui/CompletionDateHistory.tsx:57:  const [adding, setAdding] = useState<CompletionLotView | null>(null);
src/modules/cockpit/ui/CompletionDateHistory.tsx:65:  if (!view.lots.length && !view.revised.length) return null;
src/modules/cockpit/ui/CompletionDateHistory.tsx:70:      {view.lots.map((l) => (
src/modules/cockpit/ui/CompletionDateHistory.tsx:71:        <div key={l.lotKey} className="flex flex-col gap-2 border-t border-slate-100 pt-2 first:border-t-0 first:pt-0">
src/modules/cockpit/ui/CompletionDateHistory.tsx:73:            <b className="text-slate-800">{l.lot}</b>
src/modules/cockpit/ui/CompletionDateHistory.tsx:88:            <ShiftChart lot={l} />
src/modules/cockpit/ui/CompletionDateHistory.tsx:122:                <th className="pr-3 font-medium">Lot</th>
src/modules/cockpit/ui/CompletionDateHistory.tsx:135:                  <td className="pr-3">{r.lotLabel ?? r.lotKey}</td>
src/modules/cockpit/ui/CompletionDateHistory.tsx:181:          lot={adding}
src/modules/cockpit/ui/CompletionDateHistory.tsx:194:function RevisedDateDialog({ orderId, lot, today, onClose, onSaved }: { orderId: number; lot: CompletionLotView; today: string; onClose: () => void
src/modules/cockpit/ui/CompletionDateHistory.tsx:195:  const [d, setD] = useState({ revisedDate: lot.forecast > today ? lot.forecast : '', informedOn: today, refMail: '', toldTo: '', remarks: '' });
src/modules/cockpit/ui/CompletionDateHistory.tsx:206:    <Modal title={`Revised date told to client – ${lot.lot}`} onClose={onClose}>
src/modules/cockpit/ui/CompletionDateHistory.tsx:213:          const r = await recordRevisedDateAction(orderId, { ...d, lotKey: lot.lotKey, lotLabel: lot.lot });
src/modules/cockpit/ui/CompletionDateHistory.tsx:220:          Expected {dmy(lot.forecast)} · due {dmy(lot.due)}. Recording the date closes the cockpit action until the forecast moves past it.
src/modules/cockpit/ui/CompletionSettingsForm.tsx:51:        {field('factoryLeadMinDays', 'Factory lead – min days', 'Days after RM receipt (Aanchal date) the lot can be ready; the call is due this 
src/modules/controls/server/leakage.ts:113: *  - ZINC_VS_NORM: per galvanising lot with returned trips, actual zinc % vs the lot's contract zinc %.
src/modules/controls/server/leakage.ts:141:      const f = await raiseIfOut({ checkCode: 'ZINC_VS_NORM', actual, expected: r.norm, refTable: 'galv_challans', refId: r.id, refLabel: `Lot ${r.challan_no
src/modules/controls/server/leakage.ts:153:      if (!(r.sent && r.sent > 0) || r.returned <= r.sent) continue; // part-returned lots are not a variance yet
src/modules/controls/server/leakage.ts:154:      const f = await raiseIfOut({ checkCode: 'GALV_OUT_IN', actual: r.returned, expected: r.sent, refTable: 'galv_challans', refId: r.id, refLabel: `Lot ${r
src/modules/costing/ui/CostingMasterPage.tsx:14:import { INDEX_FAMILIES, LOT_SLAB_LABEL, type LotSlab } from '@/lib/costing/rmRate';
src/modules/costing/ui/CostingMasterPage.tsx:32:const SLABS: LotSlab[] = ['TRUCK_10MT', 'PART_5MT', 'SMALL_1MT', 'LOOSE'];
src/modules/costing/ui/CostingMasterPage.tsx:322:                    <td className={td}>{slab === 'SHORT_CUT_LINE' ? 'Short cut-length line (full truck)' : LOT_SLAB_LABEL[slab as LotSlab]}</td>
src/modules/costing/ui/ItemCostingPage.tsx:763:          {res.nutsBolts.lot && (
src/modules/costing/ui/ItemCostingPage.tsx:764:            <div className={`mt-2 rounded border px-3 py-1.5 text-xs ${res.nutsBolts.lot.applied === 'SMALL_LOT' ? 'border-amber-300 bg-amber-50 text-amb
src/modules/costing/ui/ItemCostingPage.tsx:765:              <span className="font-semibold">{res.nutsBolts.lot.applied === 'SMALL_LOT' ? 'Small-lot N&B rate applied' : 'Standard N&B rate applied'}</s
src/modules/dispatch/server/unbilled.ts:185:  // ---- party rate (₹/kg) from its Tally sales, for the value of lots without an order rate
src/modules/dispatch/server/unbilled.ts:270:/** Home tile: N lots · X MT · ₹Y (null when Tally sales are not loaded – shown as "–"). */
src/modules/dispatch/server/unbilled.ts:301:  return { linked, open: s.lots, red: s.red };
src/modules/drill/server/opsSources.ts:45:        { key: 'item', label: 'Item / lot' },
src/modules/drill/server/opsSources.ts:54:      basis: 'QA sampling per check line and lot (QAP orders), same rows as the QC summary table.',
src/modules/drill/server/opsSources.ts:84:        { key: 'lot', label: 'Lot' },
src/modules/drill/server/opsSources.ts:88:      rows: qc.detail.flags.map((f) => ({ href: `/orders/${f.orderId}?tab=qa`, cells: { po: f.poNumber, lot: f.lot, what: f.label, detail: f.detail }, value: 
src/modules/drill/server/opsSources.ts:468:      ? await prisma.rmReceiptLot.findMany({ where: { decision: 'REJECTED', receipt: { vendorId: v.id } }, orderBy: { id: 'desc' }, select: { id: true, secti
src/modules/drill/server/opsSources.ts:471:      tile: 'Lots rejected',
src/modules/drill/server/opsSources.ts:473:      noun: ['lot', 'lots'],
src/modules/drill/server/opsSources.ts:484:      whyZero: 'no lot of this vendor was rejected.',
src/modules/drill/server/opsSources.ts:485:      basis: 'RM receipt lots of this vendor with the decision Rejected (rejection is per size lot).',
src/modules/erp/server/import.ts:266:    // Steel rate logic (Puja 06-12-2026): only PO lines of a part lot and above (Costing Master RM_LOT_SLAB_KG
src/modules/erp/server/import.ts:267:    // PART_5MT, 5 MT) set the family rate – smaller lines carry lot premiums.
src/modules/factory/server/dimension.ts:17:  const rows = await prisma.samplingPlanRow.findMany({ where: { standard: 'IS2500-1', level: 'II' }, orderBy: { lotFrom: 'asc' } });
src/modules/factory/server/dimension.ts:18:  return rows.map((r) => ({ lotFrom: r.lotFrom, lotTo: r.lotTo, codeLetter: r.codeLetter, sampleSize: r.sampleSize }));
src/modules/factory/server/lab.ts:365:// ---------------------------------------------------------------- lot test manual (EN / BN / HI)
src/modules/factory/ui/DimensionChecksPage.tsx:149:            <label><span className={labelCls}>QAP qty per lot (override)</span><input inputMode="numeric" className={fieldCls} value={head.qapSampleQ
src/modules/factory/ui/LabInstrumentsPage.tsx:158:        <a href="/factory/lot-test-manual" className="inline-flex h-8 items-center rounded-lg border border-slate-300 bg-white px-2 text-xs font-semib
src/modules/factory/ui/LabInstrumentsPage.tsx:159:          Lot test manual (EN / HI / BN)
src/modules/factory/ui/LotTestManualPage.tsx:29:/** Lot test manual (spec 7B) in English / Bengali / Hindi with read-aloud (the app's existing speech reader). */
src/modules/factory/ui/LotTestManualPage.tsx:53:          <h1 className="text-lg font-bold text-slate-900">Lot test manual</h1>
src/modules/factory/ui/LotTestManualPage.tsx:54:          <p className="text-xs text-slate-500">How to test a lot, step by step. Choose the language and press Read aloud. (Bengali / Hindi voices depen
src/modules/factory/ui/StagePicker.tsx:6: * Stage picker of the "Stage entry" screen (Puja 06-12-2026): pick the stage, then enter lot by lot with the sample
src/modules/factory/ui/StagePicker.tsx:7: * check. Shown on /receive?home=production (lot stages) and on /factory/rework (Rework). Server-safe.
src/modules/factory/ui/StagePicker.tsx:31:          'Enter lot by lot: each card line (or cut-stock lot) with the pieces done and the sample check. The first piece of a mark on each setup must pass th
src/modules/finance/server/backwardProfit.ts:122:  // ---------------------------------------------------------------- output kg per month per order (lots going out)
src/modules/finance/server/backwardProfit.ts:333:    // Month pools -> this order's share of the lots going out (cost of a month with no lot out rides to the next one).
src/modules/finance/server/backwardProfit.ts:339:      const carried = t !== it.month ? `${it.month} had no lot out – carried to ${t}; ` : '';
src/modules/finance/server/backwardProfit.ts:340:      ledger.push({ ...it.e, amount: r2(it.e.voucherAmount * sh.share), share: sh.share, how: 'LOT', basis: `${carried}lots out ${t}: ${Math.round(sh.k
src/modules/finance/server/backwardProfit.ts:346:    if (sOut > 0 && !sSale) gaps.push(`Lots went out (${(sOut / 1000).toFixed(1)} MT) but no Tally sale is mapped to this order – map it on Accounts 
src/modules/finance/server/flowGaps.ts:109:      const rs = await prisma.rmReceipt.findMany({ select: { id: true, receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, vehicleNo: true, 
src/modules/finance/server/flowGaps.ts:110:      return rs.map((r) => ({ key: `R${r.id}`, date: ymd(r.receiptDate), party: r.supplier, docs: [r.invoiceNo], kg: r.lots.some((l) => l.wtKg !== null) ? Ma
src/modules/finance/server/steelRecon.ts:12:import { galvOverview } from '@/modules/registers/server/galvLots';
src/modules/finance/server/steelRecon.ts:63:    prisma.rmReceipt.findMany({ where: { receiptDate: range }, select: { id: true, orderId: true, receiptNo: true, receiptDate: true, supplier: true, invoic
src/modules/finance/server/steelRecon.ts:89:  // Factory receipts (accepted lots).
src/modules/finance/server/steelRecon.ts:97:    kg: r.lots.filter((l) => l.decision !== 'REJECTED').reduce((t, l) => t + (num(l.wtKg) ?? (l.nos * l.measuredLengthMm * (kgpm.get(l.sectionKey) ?? 0)) / 
src/modules/finance/server/takeover.ts:10:import { PROVISIONAL_NOTE, checkBill, massBalance, matchReadyStock, monthsBetween, type BillCheck, type MbMonthIn, type MbMonthOut, type MonthReady, type OutM
src/modules/finance/server/takeover.ts:37:    const [s, lots, run] = await Promise.all([
src/modules/finance/server/takeover.ts:39:      prisma.readyStockLot.aggregate({ where: { active: true }, _count: true, _sum: { kg: true } }),
src/modules/finance/server/takeover.ts:43:    const provisional = !takeoverDate || lots._count === 0;
src/modules/finance/server/takeover.ts:49:      list: { lots: lots._count, kg: lots._sum.kg?.toNumber() ?? 0, fileName: s?.listFileName ?? null, by: s?.listUploadedBy ?? null, at: s?.listUploadedAt?.t
src/modules/finance/server/takeover.ts:81:        if (parsed.lots.length) break;
src/modules/finance/server/takeover.ts:86:    if (!parsed?.lots.length) throw new UserError(lastErr || 'No ready-stock line found in the file.');
src/modules/finance/server/takeover.ts:92:    const lots = parsed.lots;
src/modules/finance/server/takeover.ts:94:      await tx.readyStockLot.updateMany({ where: { active: true }, data: { active: false } });
src/modules/finance/server/takeover.ts:95:      await tx.readyStockLot.createMany({ data: lots.map((l) => ({ markNo: l.markNo, sectionLabel: l.sectionLabel, sectionKey: toSectionKey(l.sectionLabel), l
src/modules/finance/server/takeover.ts:98:    const kg = r1(lots.reduce((t, l) => t + l.kg, 0));
src/modules/finance/server/takeover.ts:99:    await log(user, 'ready_stock_lots', 0, 'upload', null, { file: file.name, lots: lots.length, kg, skipped: parsed.skipped.length });
src/modules/finance/server/takeover.ts:100:    const r = await runReadyStockChecks(user, `Ready-stock list uploaded (${lots.length} lines)`);
src/modules/finance/server/takeover.ts:101:    return `Ready-stock list loaded: ${lots.length} lines, ${kg.toLocaleString('en-IN')} kg${parsed.skipped.length ? ` (${parsed.skipped.length} rows skipped
src/modules/finance/server/takeover.ts:167:  const [lots, items] = await Promise.all([
src/modules/finance/server/takeover.ts:168:    prisma.readyStockLot.findMany({ where: { active: true }, orderBy: { id: 'asc' } }),
src/modules/finance/server/takeover.ts:174:  if (!lots.length) return [];
src/modules/finance/server/takeover.ts:175:  const rl: ReadyLot[] = lots.map((l) => ({ id: l.id, markNo: l.markNo, sectionKey: l.sectionKey, kg: l.kg.toNumber(), pcs: l.pcs }));
src/modules/finance/ui/TakeoverCard.tsx:30:          {t.provisional && <div className="mt-2 rounded bg-amber-50 p-2 text-sm text-amber-900"><b>Provisional</b> – {t.takeoverDate ? 'ready-stock list p
src/modules/finance/ui/TakeoverCard.tsx:48:              <span className="text-xs text-slate-600">{t.list.lots ? `${t.list.lots} lines · ${Math.round(t.list.kg).toLocaleString('en-IN')} kg · ${t.lis
src/modules/fix/server/draftReceiptProvider.ts:27:  lots: number;
src/modules/fix/server/draftReceiptProvider.ts:35:/** Receipts whose indent (or the indent of a lot's line) is still a Draft. */
src/modules/fix/server/draftReceiptProvider.ts:37:  // Lots received on a line of a Draft indent (the lot has no relation to its line – raw SQL).
src/modules/fix/server/draftReceiptProvider.ts:39:    SELECT DISTINCT l.receipt_id, i.indent_no FROM rm_receipt_lots l JOIN rm_indent_lines il ON il.id = l.indent_line_id JOIN rm_indents i ON i.id = i
src/modules/fix/server/draftReceiptProvider.ts:45:    select: { id: true, receiptNo: true, receiptDate: true, supplier: true, orderId: true, order: { select: { poNumber: true } }, indent: { select: { 
src/modules/fix/server/draftReceiptProvider.ts:52:    return { key, receiptId: r.id, receiptNo: r.receiptNo, date: dmy(r.receiptDate), supplier: r.supplier, orderId: r.orderId, poNumber: r.order.poNum
src/modules/fix/server/draftReceiptProvider.ts:71:      { label: 'Lots / kg', value: `${row.lots} lot(s) · ${row.kg.toLocaleString('en-IN')} kg` },
src/modules/fix/server/jwOrderProvider.ts:73:      : { label: 'No order – repairs, trials, own use', ruleOk: true, ruleNote: null, placeholder: 'What was it (repair job, trial lot, own use …)' },
src/modules/fix/server/unbilledProvider.ts:73:    notApplicable: { label: 'Sample / replacement / inter-company', ruleOk: false, ruleNote: 'Exception – Admin confirms', placeholder: 'Sample, Replace
src/modules/fix/server/voucherSize.ts:93:      .findMany({ where: { receiptDate: { gte: from } }, select: { id: true, receiptNo: true, receiptDate: true, supplier: true, invoiceNo: true, lots: { selec
src/modules/fix/server/voucherSize.ts:114:      lines: r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => ({ sectionKey: l.sectionKey, kg: num(l.wtKg) ?? (l.nos * l.measuredLengthMm * (kgpm.ge
src/modules/inspection/server/calls.ts:35:import { blockingFlagsForCall, groupByLot } from '@/lib/qa/flags';
src/modules/inspection/server/calls.ts:109:  const [parts, stage, galv, prod, calls, lots, legacy, packing] = await Promise.all([
src/modules/inspection/server/calls.ts:120:      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
src/modules/inspection/server/calls.ts:136:    lots,
src/modules/inspection/server/calls.ts:186:    rmLots: facts.lots,
src/modules/inspection/server/calls.ts:277: * report, TC, record, calibration) is open on a lot holding one of the called marks, or on the order.
src/modules/inspection/server/calls.ts:284:  const list = groupByLot(open).map((g) => `${g.lotLabel}: ${g.flags.map((x) => x.label).join(', ')}`);
src/modules/inspection/server/calls.ts:286:    `The inspection call cannot be raised: still to be arranged – ${list.slice(0, 6).join('; ')}${list.length > 6 ? ` (+${list.length - 6} more lots)` : ''
src/modules/inspection/server/calls.ts:345:    toBeArranged: groupByLot(qa.flags),
src/modules/inspection/server/calls.ts:394:/** Lot lines from picked marks: qty up to BOM qty less what other calls offered (projected lots allowed). */
src/modules/inspection/server/calls.ts:504:/** Edit a draft: header fields, manual ticks and (optionally) the lot lines. */
src/modules/inspection/server/calls.ts:509:    // The factory (non-Admin) may change only the inspection date, lot qty and contact person; the rest is locked.
src/modules/inspection/server/reply.ts:18:/** Call by its number (CCPL/0034/2026-27), or order + lot (call id, call no, planning no, or the 1-based call of the order). */
src/modules/inspection/server/reply.ts:27:  if (!Number.isInteger(orderId) || orderId <= 0) throw new UserError('Give callNo, or orderId + lot.');
src/modules/inspection/server/reply.ts:30:  const lot = s(b.lot, 60);
src/modules/inspection/server/reply.ts:31:  if (!lot) {
src/modules/inspection/server/reply.ts:33:    throw new UserError(`Order ${orderId} has ${calls.length} calls: give the lot.`);
src/modules/inspection/server/reply.ts:35:  const L = lot.toUpperCase();
src/modules/inspection/server/reply.ts:37:    calls.find((c) => String(c.id) === lot) ??
src/modules/inspection/server/reply.ts:40:    (/^\d+$/.test(lot) && Number(lot) >= 1 && Number(lot) <= calls.length ? calls[Number(lot) - 1] : undefined);
src/modules/inspection/server/reply.ts:41:  if (!hit) throw new UserError(`Lot ${lot} not found on order ${orderId}.`);
src/modules/inspection/types.ts:4:import type { QaLotType } from '@/lib/qa/forms';
src/modules/inspection/types.ts:130:  /** Lot-wise open "TO BE ARRANGED" items (Puja 01-12-2026): block the call for lots holding its marks. */
src/modules/inspection/types.ts:131:  toBeArranged: { key: string; lotType: QaLotType; lotId: number | null; lotLabel: string; flags: QaFlag[] }[];
src/modules/inspection/types.ts:138:  projectedReadiness?: { lot: string; readyFrom: string; readyTo: string; basis: 'RM' | 'FORECAST'; note: string; callDue: string } | null;
src/modules/inspection/ui/InspectionCallsPanel.tsx:114:          Projected readiness ({view.projectedReadiness.lot}): {dmy(view.projectedReadiness.readyFrom)}
src/modules/inspection/ui/InspectionCallsPanel.tsx:123:          note="A call cannot be approved or sent for marks from a lot listed here (order-level items stop every call). Close them on the order's
src/modules/inspection/ui/InspectionCallsPanel.tsx:188:          Ready = min(stage-accepted, galvanised IN, BOM qty) per mark. Default inspection qty = available ready qty; a part lot or a projected q
src/modules/inspection/ui/InspectionCallsPanel.tsx:376:                title={red.length ? 'Enabled when the lot is ready and the pre-call checklist is green' : 'Numbers the call and mails letter + An
src/modules/inspection/ui/InspectionCallsPanel.tsx:657:          <legend className="px-1 text-xs font-semibold text-slate-700">Lot qty (0 removes the mark)</legend>
src/modules/maintenance/server/jobAilRemap.ts:7://  3. Lanarsy angle line 5496 mm: lots re-judged with the supplier length step (5500 mm; 5510 = OK); the false
src/modules/maintenance/server/jobAilRemap.ts:12://  6. Weights of every lot on these receipts / invoices = measured length × nos × section master kg/m; a typed figure
src/modules/maintenance/server/jobAilRemap.ts:15:// Undo (maintenance page) restores rm_receipt_lots / rm_receipts / rm_indent_lines from the run's copy.
src/modules/maintenance/server/jobAilRemap.ts:80:    await log('rm_receipts', made.id, 'created', null, `same no. as receipt #${src.id}, carries lots moved from it`);
src/modules/maintenance/server/jobAilRemap.ts:90:    const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: recA.map((r) => r.id) } }, select: { id: true, sectionKey: true, receip
src/modules/maintenance/server/jobAilRemap.ts:92:    const angleLots = lots.filter((l) => isAngle(l.sectionKey));
src/modules/maintenance/server/jobAilRemap.ts:93:    const l5000 = angleLots.filter((l) => l.measuredLengthMm === 5000 && l.nos === 84);
src/modules/maintenance/server/jobAilRemap.ts:94:    if (l5000.length !== 1) note('2 lot 5000 mm × 84', l5000.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', `${RECEIPT_A} angle lots: ${angle
src/modules/maintenance/server/jobAilRemap.ts:96:      const lot = l5000[0];
src/modules/maintenance/server/jobAilRemap.ts:97:      const v = supplyLengthStatus(4700, lot.measuredLengthMm, ps.tolPlusMm, stepMm);
src/modules/maintenance/server/jobAilRemap.ts:98:      const off = offcutOf({ orderedMm: 4700, measuredMm: lot.measuredLengthMm, nos: lot.nos, kgPerM: kgm.get(lot.sectionKey) ?? null });
src/modules/maintenance/server/jobAilRemap.ts:101:      changes.push({ Lot: lot.id, Receipt: RECEIPT_A, From: `${srcA.order.poNumber} · ordered ${lot.orderedLengthMm} mm · ${lot.lengthStatus}`, To: 
src/modules/maintenance/server/jobAilRemap.ts:104:        await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { receiptId: rid!, indentLineId: line4700.id, orderedLengthMm: 4700, lengthSta
src/modules/maintenance/server/jobAilRemap.ts:105:        await log('rm_receipt_lots', lot.id, 'moved to the R-PO-138 4700 mm line', `receipt #${lot.receiptId}, line ${lot.indentLineId ?? '-'}, ordere
src/modules/maintenance/server/jobAilRemap.ts:106:        touched.add(lot.receiptId).add(rid!);
src/modules/maintenance/server/jobAilRemap.ts:108:      note('2 lot 5000 mm × 84 → 4700 mm line', apply ? (line4700 ? 'MOVED' : 'NOT MOVED – target line missing') : 'WILL MOVE', remark);
src/modules/maintenance/server/jobAilRemap.ts:111:    const l4270 = angleLots.filter((l) => l.measuredLengthMm === 4270 && l.nos === 1);
src/modules/maintenance/server/jobAilRemap.ts:112:    if (l4270.length !== 1) note('4 lot 4270 mm × 1', l4270.length ? 'MORE THAN ONE – not guessed' : 'NOT FOUND', RECEIPT_A);
src/modules/maintenance/server/jobAilRemap.ts:114:      const lot = l4270[0];
src/modules/maintenance/server/jobAilRemap.ts:116:      changes.push({ Lot: lot.id, Receipt: RECEIPT_A, From: `${srcA.order.poNumber} · ${lot.decision}`, To: `${LCC} · ACCEPTED · for mark 4P-6`, De
src/modules/maintenance/server/jobAilRemap.ts:119:        await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { receiptId: rid!, indentLineId: null, orderedLengthMm: 4270, lengthStatus: 'O
src/modules/maintenance/server/jobAilRemap.ts:120:        await log('rm_receipt_lots', lot.id, 'accepted, allocated to LCC 4P-6', `receipt #${lot.receiptId}, ${lot.decision}`, `receipt #${rid}, ACCEPT
src/modules/maintenance/server/jobAilRemap.ts:121:        touched.add(lot.receiptId).add(rid!);
src/modules/maintenance/server/jobAilRemap.ts:123:      note('4 lot 4270 mm × 1 → LCC 42008150 4P-6', apply ? 'DONE' : 'WILL DO', remark);
src/modules/maintenance/server/jobAilRemap.ts:129:  const lb = recB.length ? await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: recB.map((r) => r.id) }, measuredLengthMm: 5550, nos: 27 }, 
src/modules/maintenance/server/jobAilRemap.ts:133:    const lot = lbF[0];
src/modules/maintenance/server/jobAilRemap.ts:134:    const remark = `Accepted at the supplied length 5550 mm (ordered ${lot.orderedLengthMm} mm)`;
src/modules/maintenance/server/jobAilRemap.ts:135:    changes.push({ Lot: lot.id, Receipt: RECEIPT_B, From: `${lot.decision} · ${lot.lengthStatus}`, To: 'ACCEPTED · OK', Decision: 'ACCEPTED', Note: 
src/modules/maintenance/server/jobAilRemap.ts:137:      await prisma.rmReceiptLot.update({ where: { id: lot.id }, data: { decision: 'ACCEPTED', lengthStatus: 'OK', decisionReason: 'Puja 06-12-2026: ac
src/modules/maintenance/server/jobAilRemap.ts:138:      await log('rm_receipt_lots', lot.id, 'accepted at supplied length', `${lot.decision} / ${lot.lengthStatus}`, 'ACCEPTED / OK (5550 mm)');
src/modules/maintenance/server/jobAilRemap.ts:139:      touched.add(lot.receiptId);
src/modules/maintenance/server/jobAilRemap.ts:148:  const all = await prisma.rmReceiptLot.findMany({ where: { receiptId: { in: mine.map((r) => r.id) } }, select: { id: true, receiptId: true, sectionKe
src/modules/maintenance/server/jobAilRemap.ts:149:  const weighed = new Map((await prisma.$queryRaw<{ id: number; w: number | null }[]>`SELECT id, weighed_kg::float AS w FROM rm_receipt_lots WHERE id 
src/modules/maintenance/server/jobAilRemap.ts:164:    wtRows.push({ Lot: l.id, Section: l.sectionLabel ?? l.sectionKey, Nos: l.nos, 'Ordered mm': l.orderedLengthMm, 'Measured mm': l.measuredLengthMm, 
src/modules/maintenance/server/jobAilRemap.ts:166:      await prisma.rmReceiptLot.update({ where: { id: l.id }, data: { ...(wChange ? { wtKg: w.wtKg! } : {}), ...(sChange ? { lengthStatus: status } : 
src/modules/maintenance/server/jobAilRemap.ts:167:      if (wChange) await prisma.$executeRaw`UPDATE rm_receipt_lots SET weighed_kg = coalesce(weighed_kg, ${typed}) WHERE id = ${l.id}`.catch(() => 0);
src/modules/maintenance/server/jobAilRemap.ts:168:      await log('rm_receipt_lots', l.id, 'weight / length status', `${typed ?? '-'} kg · ${l.lengthStatus}`, `${w.wtKg ?? typed ?? '-'} kg (standard)
src/modules/maintenance/server/jobAilRemap.ts:172:  note('3 + 6 lots re-judged (length step, standard kg)', apply ? `${wtRows.length} lots updated` : `${wtRows.length} lots to update`, `${mine.length}
src/modules/maintenance/server/jobAilRemap.ts:183:    'Lots moved / decided': changes,
src/modules/maintenance/server/jobBackfill.ts:53:    select: { id: true, orderId: true, poNumber: true, sheetRow: true, markNo: true, section: true, sectionKey: true, bomPieceId: true, indentKind: tru
src/modules/maintenance/server/jobBomBackfill.ts:131:  const regSelect = { include: { lot: { select: { planningNo: true } } } } as const;
src/modules/maintenance/server/jobBomBackfill.ts:210:      const dp = draftPieces(reg.lines.map((l) => ({ rowKey: l.rowKey, markNo: l.markNo, memberDescription: l.memberDescription, itemDescription: l
src/modules/maintenance/server/jobBomBackfill.ts:245:              columnMap: { source: 'REGISTER_2811', note: 'One piece per mark; planning lots added up', job: 'BOM_BACKFILL_0612' },
src/modules/maintenance/server/jobLotAlloc.ts:1:// LOT_ALLOC_0612 (Puja 06-12-2026, Aanchal 4-5 Dec receipts): every received lot that is not rejected and has no
src/modules/maintenance/server/jobLotAlloc.ts:5:// Reservations (production jobs) are not touched here: they follow on the next receipt / lot decision / re-plan / BOM
src/modules/maintenance/server/jobLotAlloc.ts:15:  const { allocateLots, lotAllocTable } = await import('@/modules/rm/server/lotAllocations');
src/modules/maintenance/server/jobLotAlloc.ts:20:    await prisma.$queryRaw<{ id: number }[]>`SELECT l.id FROM rm_receipt_lots l
src/modules/maintenance/server/jobLotAlloc.ts:21:      WHERE l.decision <> 'REJECTED' AND NOT EXISTS (SELECT 1 FROM rm_lot_allocations a WHERE a.lot_id = l.id) ORDER BY l.id`
src/modules/maintenance/server/jobLotAlloc.ts:23:  const run = await allocateLots(ids, apply ? user! : { id: null, name: 'dry run' }, { dry: !apply });
src/modules/maintenance/server/jobLotAlloc.ts:25:  const lots = ids.length
src/modules/maintenance/server/jobLotAlloc.ts:26:    ? await prisma.rmReceiptLot.findMany({ where: { id: { in: ids } }, select: { id: true, sectionKey: true, sectionLabel: true, measuredLengthMm: true
src/modules/maintenance/server/jobLotAlloc.ts:28:  const lm = new Map(lots.map((l) => [l.id, l]));
src/modules/maintenance/server/jobLotAlloc.ts:33:  const byOrder = new Map<string, { bars: number; kg: number; lots: number }>();
src/modules/maintenance/server/jobLotAlloc.ts:35:    const l = lm.get(r.lotId);
src/modules/maintenance/server/jobLotAlloc.ts:39:        Lot: r.lotId,
src/modules/maintenance/server/jobLotAlloc.ts:46:        'Lot bars': l?.nos ?? '',
src/modules/maintenance/server/jobLotAlloc.ts:57:      const o = byOrder.get(po) ?? { bars: 0, kg: 0, lots: 0 };
src/modules/maintenance/server/jobLotAlloc.ts:60:      o.lots += 1;
src/modules/maintenance/server/jobLotAlloc.ts:67:      { Item: 'Lots without an allocation (not rejected)', Value: ids.length },
src/modules/maintenance/server/jobLotAlloc.ts:68:      { Item: apply ? 'Lots written' : 'Lots to write', Value: run.changed },
src/modules/maintenance/server/jobLotAlloc.ts:69:      { Item: 'Lots with a manual allocation (left as they are)', Value: run.manualKept },
src/modules/maintenance/server/jobLotAlloc.ts:71:      { Item: 'Reservation', Value: 'Not re-run by this job – it follows on the next receipt / lot decision / re-plan / BOM confirm of each order' },
src/modules/maintenance/server/jobLotAlloc.ts:73:    'By order': [...byOrder].sort((a, b) => b[1].kg - a[1].kg).map(([po, v]) => ({ Order: po, Lots: v.lots, Bars: v.bars, MT: Math.round(v.kg) / 1000 }
src/modules/maintenance/server/jobPbi.ts:118:    select: { id: true, orderId: true, sectionKey: true, source: true, poNumber: true, bomSlNo: true, markNo: true, rmOrderQty: true, rmOrderLengthMm: true
src/modules/maintenance/server/jobPbi.ts:123:    const k = progressKey(l.lot.planningNo, l.bomSlNo, l.markNo);
src/modules/maintenance/server/jobPbi.ts:203:      const lot = await prisma.registerPlanningLot.upsert({
src/modules/maintenance/server/jobPbi.ts:213:          source: PBI_SOURCE, rowKey, sheetRow: i + 2, lotId: lot.id, orderId, poNumber: po, poNumberRaw: v.poCell, splitIndex: si, splitCount: pos.length,
src/modules/maintenance/server/jobPbi.ts:228:        await prisma.registerPlanningLot.update({ where: { id: lot.id }, data: { lineCount: { increment: 1 } } });
src/modules/maintenance/server/jobRmFix.ts:2://  1. Receipt weights: a lot whose typed weight is further from its standard weight (length × nos × section master
src/modules/maintenance/server/jobRmFix.ts:21: * Step "lot weights" (shared by RM_FIX_0612 and SECTION_REKEY_0612): every lot whose typed kg is outside the limit of
src/modules/maintenance/server/jobRmFix.ts:23: * else through the current key function (old keys "FT75X40" / "L75X75X6", FT / FL by the master), else the lot label –
src/modules/maintenance/server/jobRmFix.ts:24: * so lots with keys from before the 28-11 rules are no longer skipped. Lots still without a kg/m are listed.
src/modules/maintenance/server/jobRmFix.ts:34:  const lots = await prisma.rmReceiptLot.findMany({
src/modules/maintenance/server/jobRmFix.ts:40:  const wrong: { lotId: number; receiptId: number; row: Record<string, unknown>; oldKg: number; newKg: number }[] = [];
src/modules/maintenance/server/jobRmFix.ts:42:  const perLot = new Map<number, { before: number; after: number }>();
src/modules/maintenance/server/jobRmFix.ts:43:  for (const l of lots) {
src/modules/maintenance/server/jobRmFix.ts:47:    perLot.set(l.id, { before: typed && typed > 0 ? typed : (v.stdKg ?? 0), after: typed && typed > 0 && v.ok ? typed : (v.stdKg ?? typed ?? 0) });
src/modules/maintenance/server/jobRmFix.ts:51:        lotId: l.id,
src/modules/maintenance/server/jobRmFix.ts:66:      if (keepTyped) await prisma.$executeRaw`UPDATE rm_receipt_lots SET weighed_kg = coalesce(weighed_kg, ${w.oldKg}) WHERE id = ${w.lotId}`;
src/modules/maintenance/server/jobRmFix.ts:68:        prisma.rmReceiptLot.update({ where: { id: w.lotId }, data: { wtKg: w.newKg } }),
src/modules/maintenance/server/jobRmFix.ts:69:        prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: w.lotId, fieldName: 'actual weight (kg) – corrected to the standard weig
src/modules/maintenance/server/jobRmFix.ts:81:  return { limit, lots, wrong, noKgm, perLot, lotsFixed, receiptsRechecked, kgmOf };
src/modules/maintenance/server/jobRmFix.ts:92:  const { limit, lots, wrong, noKgm, perLot, lotsFixed, receiptsRechecked, kgmOf } = await lotWeightStep(ctx);
src/modules/maintenance/server/jobRmFix.ts:93:  const byRecDate = new Map<string, { before: number; after: number; lots: number }>();
src/modules/maintenance/server/jobRmFix.ts:94:  const byEntryDate = new Map<string, { before: number; after: number; lots: number }>();
src/modules/maintenance/server/jobRmFix.ts:95:  for (const l of lots) {
src/modules/maintenance/server/jobRmFix.ts:97:    const p = perLot.get(l.id)!;
src/modules/maintenance/server/jobRmFix.ts:99:      const c = m.get(d) ?? { before: 0, after: 0, lots: 0 };
src/modules/maintenance/server/jobRmFix.ts:102:      c.lots++;
src/modules/maintenance/server/jobRmFix.ts:108:  const dupKey = new Map<string, typeof lots>();
src/modules/maintenance/server/jobRmFix.ts:109:  for (const l of lots) {
src/modules/maintenance/server/jobRmFix.ts:118:  const onDraft = [...new Map(lots.filter((l) => l.receipt.indent?.status === 'DRAFT').map((l) => [l.receipt.id, l])).values()];
src/modules/maintenance/server/jobRmFix.ts:171:  const dates = (m: Map<string, { before: number; after: number; lots: number }>) =>
src/modules/maintenance/server/jobRmFix.ts:172:    [...m.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 60).map(([d, c]) => ({ Date: d, Lots: c.lots, 'MT as stored': mt(c.before), 'MT af
src/modules/maintenance/server/jobRmFix.ts:177:      { Item: ctx.apply ? 'Receipt lots set to the standard weight' : 'Receipt lots with a wrong typed weight', Value: ctx.apply ? lotsFixed : wrong.leng
src/modules/maintenance/server/jobRmFix.ts:179:      { Item: 'Receipt lots without a kg/m in the section master (weight not checked – see sheet)', Value: noKgm.length },
src/modules/maintenance/server/jobRmFix.ts:187:    'Lots without kg-m': noKgm,
src/modules/maintenance/server/jobSectionRekey.ts:8://  2. Lot weights: RM_FIX_0612's step (lotWeightStep) – lots typed in MT / outside the limit get the standard kg.
src/modules/maintenance/server/jobSectionRekey.ts:17:  'section_master', 'rm_purchase_items', 'master_versions', 'bom_pieces', 'rm_indent_lines', 'rm_receipt_lots', 'rm_store_stock', 'production_entri
src/modules/maintenance/server/jobSectionRekey.ts:21:  'cut_piece_stock', 'stock_allocations', 'purchase_line_state', 'purchase_enquiry_lines', 'ready_stock_lots', 'tally_item_map',
src/modules/maintenance/server/jobSectionRekey.ts:25:/** Lot weight step (same copies as RM_FIX_0612). */
src/modules/maintenance/server/jobSectionRekey.ts:156:  // ---------------------------------------------------------------- 2. lot weights (after the re-key)
src/modules/maintenance/server/jobSectionRekey.ts:161:  const shown = new Set(['bom_pieces', 'rm_indent_lines', 'rm_receipt_lots', 'rm_store_stock']);
src/modules/maintenance/server/jobSectionRekey.ts:192:      { Item: ctx.apply ? 'Step 2 – receipt lots set to the standard kg' : 'Step 2 – receipt lots with a wrong typed kg', Value: ctx.apply ? w
src/modules/maintenance/server/jobSectionRekey.ts:194:      { Item: 'Step 2 – lots still without a kg/m (see sheet)', Value: w.noKgm.length },
src/modules/maintenance/server/jobSectionRekey.ts:204:    'Lot weights': w.wrong.map((x) => x.row),
src/modules/maintenance/server/jobSectionRekey.ts:205:    'Lots without kg-m': w.noKgm,
src/modules/maintenance/server/maintenance.ts:40:  RM_FIX_0612: { label: 'RM fixes 06-12-2026: wrong receipt weights -> standard kg (vendor checks re-run without messages, unsent notes rebuilt), legac
src/modules/maintenance/server/maintenance.ts:41:  AIL_REMAP_0612: { label: 'Aanchal receipts 04/05-12 (inv AIL/P/26-27/1340, 1344): R-PO-138 4700 mm line for Badarpur, RCV-261205-191833 5000 mm × 84
src/modules/maintenance/server/maintenance.ts:43:  SECTION_REKEY_0612: { label: 'Section names the same everywhere: every stored section key re-keyed with the current key function (FT / FL decided by 
src/modules/maintenance/server/maintenance.ts:44:  LOT_ALLOC_0612: { label: 'RM lots -> orders: every received lot (not rejected, no allocation yet) split over the indent line\'s order, then other liv
src/modules/maintenance/server/maintenance.ts:51:const BACKUP_TABLES = ['register_lines', 'register_planning_lots', 'production_entries', 'rm_indents', 'rm_indent_lines', 'cost_rates'];
src/modules/maintenance/server/maintenance.ts:319:      // RM lot allocation (LOT_ALLOC_0612): the rows the run wrote go (the lots fall back to their receipt's order).
src/modules/maintenance/server/maintenance.ts:322:        done.push(`${la.rowCount} lot allocation rows deleted`);
src/modules/maintenance/server/maintenance.ts:368:      // RM fixes: lot weights, legacy bars / bar lengths and indent bar totals back from the run's copy.
src/modules/maintenance/server/maintenance.ts:370:        const bl = bk('rm_receipt_lots');
src/modules/maintenance/server/maintenance.ts:372:          const w = await c.query(`UPDATE rm_receipt_lots x SET wt_kg = b.wt_kg FROM ${bl} b WHERE x.id = b.id AND x.wt_kg IS DISTINCT FROM b.wt_kg`);
src/modules/maintenance/server/maintenance.ts:373:          done.push(`${w.rowCount} receipt lot weights restored (vendor checks: press Re-check on the receipt)`);
src/modules/maintenance/server/maintenance.ts:387:      // .active if present) back from the run's copy by id; lot weights as RM_FIX_0612.
src/modules/maintenance/server/maintenance.ts:407:        const bl = bk('rm_receipt_lots');
src/modules/maintenance/server/maintenance.ts:409:          const w = await c.query(`UPDATE rm_receipt_lots x SET wt_kg = b.wt_kg FROM ${bl} b WHERE x.id = b.id AND x.wt_kg IS DISTINCT FROM b.wt_kg`);
src/modules/maintenance/server/maintenance.ts:410:          done.push(`${w.rowCount} receipt lot weights restored (vendor checks: press Re-check on the receipt)`);
src/modules/maintenance/server/maintenance.ts:423:        const bp = bk('register_planning_lots');
src/modules/maintenance/server/maintenance.ts:425:          const lots = await c.query(`DELETE FROM register_planning_lots WHERE source = 'PBI_0612' AND NOT EXISTS (SELECT 1 FROM ${bp} b WHERE b.id = 
src/modules/maintenance/server/maintenance.ts:426:          done.push(`${lots.rowCount} new planning lots deleted`);
src/modules/orderExec/server/forecast.ts:17:/** Cockpit forecast completion per order ("Full PO" lot) – the same numbers as Home → Deliveries at risk. */
src/modules/orderExec/server/forecast.ts:32:      if (r.lot !== 'Full PO' && out.has(r.orderId)) continue;
src/modules/orderExec/server/forecast.ts:33:      if (r.lot === 'Full PO' || !out.has(r.orderId)) out.set(r.orderId, { due: r.due, forecast: r.forecast, slipDays: r.slipDays, status: r.status, stage: 
src/modules/orderExec/server/orderViews.ts:197:        (SELECT sum(coalesce(l.wt_kg, 0)) FROM rm_receipts rr JOIN rm_receipt_lots l ON l.receipt_id = rr.id WHERE rr.order_id = o.id)::float AS received
src/modules/orderExec/server/purchase.ts:16: * to a supplier / local purchase / stock – Draft too; mail POs are booked on indent lines), received (lots not
src/modules/orderExec/server/purchase.ts:31:    // Lot kg = standard kg (measured length × nos × section master kg/m), whatever was typed (Puja 06-12-2026).
src/modules/orderExec/server/purchase.ts:35:      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id LEFT JOIN section_master sm ON sm.section_key = l.
src/modules/orderExec/ui/PurchasePosition.tsx:26:        Required = Issued + Draft indents · Ordered = lines with a PO (mail POs included) / supplier / local purchase / stock · Received = lots not r
src/modules/orders/server/docRepository.ts:154:      path: ['QA records', r.form, ...(r.lotLabel ? [r.lotLabel] : [])],
src/modules/orders/server/docRepository.ts:168:      title: `${e.sl} ${e.appStage}${e.markNo ? ` · ${e.markNo}` : ''}${e.lotLabel ? ` · ${e.lotLabel}` : ''}`,
src/modules/orders/server/query.ts:56:    EXISTS (SELECT 1 FROM rm_receipts rr JOIN rm_receipt_lots rl ON rl.receipt_id = rr.id WHERE rr.order_id = o.id) AS rm_received,
src/modules/overview/server/flags.ts:126:  -- 9. Short RM lot accepted (re-planned / debit note) without a debit note no, or still pending mapping.
src/modules/overview/server/flags.ts:127:  SELECT rr.order_id, 'RM_SHORT_OPEN', 'medium', 'Short RM lot not settled',
src/modules/overview/server/flags.ts:128:         count(*) || ' short lot(s) on GRN ' || string_agg(DISTINCT rr.receipt_no, ', ') || ' pending mapping or need the debit note no.',
src/modules/overview/server/flags.ts:130:  FROM rm_receipts rr JOIN rm_receipt_lots rl ON rl.receipt_id = rr.id
src/modules/packing/server.ts:74:/** Make the packing list of an inspection lot (call), DI or dispatch. One list per call / DI / dispatch. */
src/modules/packing/server.ts:77:  if (!['CALL', 'DI', 'DISPATCH'].includes(source)) throw new UserError('Choose the source: inspection lot, DI or dispatch.');
src/modules/packing/server.ts:104:  if (dup) throw new UserError(`Packing list ${dup.listNo} already exists for this ${source === 'CALL' ? 'inspection lot' : source === 'DI' ? 'DI' : 'dispatch'}.`);
src/modules/packing/server.ts:105:  if (!src.length) throw new UserError(source === 'CALL' ? 'The call has no marks.' : 'No inspected (accepted) pieces left to pack on this order: make the list from t
src/modules/packing/server.ts:170:    if (r.sourceType === 'CALL') return `Inspection lot ${calls.find((c) => c.id === r.callId)?.callNo ?? `call #${r.callId}`}`;
src/modules/packing/ui/PackingListsPage.tsx:34:/** Mark-wise packing list + weight list per inspection lot / DI / dispatch (Puja 28-11-2026). */
src/modules/packing/ui/PackingListsPage.tsx:85:          Mark-wise packing list per inspection lot, DI or dispatch: Part No + mark, pieces, black / galvanised kg and bundle no. Weights from the unit w
src/modules/packing/ui/PackingListsPage.tsx:86:          black x (1 + zinc %), zinc % measured on the order&apos;s galvanising IN challans (editable). A list made for an inspection lot ticks the call&
src/modules/packing/ui/PackingListsPage.tsx:103:                {sources.calls.length > 0 && <optgroup label="Inspection lot (call)">{sources.calls.map((c) => <option key={c.id} value={`CALL:${c.id}`}
src/modules/poIntake/server/poProgress.ts:106:  const [pieces, lots, pulls, entries, challans, dispatches, invoices, orderedLines, reworkCosts, reworkItemCosts] = await Promise.all([
src/modules/poIntake/server/poProgress.ts:108:    prisma.rmReceiptLot.findMany({
src/modules/poIntake/server/poProgress.ts:155:  const receiptIndentIds = [...new Set(lots.map((l) => l.receipt.indentId).filter((x): x is number => !!x))];
src/modules/poIntake/server/poProgress.ts:162:  // Additional-supply lots (R93): their loss lines are booked to the original order (guarded until the migration runs).
src/modules/poIntake/server/poProgress.ts:164:    .$queryRaw<{ id: number; order_id: number; lot_no: string; head: string; amount: number | null; note: string | null; created_at: Date }[]>(
src/modules/poIntake/server/poProgress.ts:165:      sql`SELECT c.id, l.order_id, l.lot_no, c.head, c.amount::float AS amount, c.note, c.created_at FROM additional_supply_cost_lines c JOIN additional_s
src/modules/poIntake/server/poProgress.ts:213:    for (const l of lots.filter((x) => x.receipt.orderId === o.id && x.receipt.indentId)) {
src/modules/poIntake/server/poProgress.ts:215:      if (t.length) tally.set(`Receipt ${l.receipt.receiptNo} lot #${l.id}`, [...new Set(t)].join(', '));
src/modules/poIntake/server/poProgress.ts:246:        receipts: lots
src/modules/poIntake/server/poProgress.ts:248:          .map((l) => ({ lotId: l.id, receiptNo: l.receipt.receiptNo, date: ymd(l.receipt.receiptDate), sectionKey: l.sectionKey, decision: l.decision, wt
src/modules/poIntake/server/poProgress.ts:281:          .concat(addlCosts.filter((c) => c.order_id === o.id && c.amount !== null).map((c) => ({ ref: `Additional supply ${c.lot_no} (loss): ${c.head} #$
src/modules/production/dailyPlanTypes.ts:40:  /** Every section + order lot with open BOM balance: Plan now / Ordered – awaiting / Missing, indent / PO status, vendor (user 04-12-2026). */
src/modules/production/dailyPlanTypes.ts:41:  lots: SmRow[];
src/modules/production/dailyPlanTypes.ts:380:export interface ReceiptLotRow {
src/modules/production/dailyPlanTypes.ts:381:  lotId: number;
src/modules/production/dailyPlanTypes.ts:417:  lots: ReceiptLotRow[];
src/modules/production/dailyPlanTypes.ts:427:/** Received lots waiting for a decision (Flags to Puja), with the short-bar suggestion. */
src/modules/production/dailyPlanTypes.ts:429:  lotId: number;
src/modules/production/jobTypes.ts:39:  /** The source steel lot has no traceable TC / NABL report: "NABL TEST TO BE ARRANGED" (not a block). */
src/modules/production/jobTypes.ts:130:  /** Open "NABL TEST TO BE ARRANGED" flags of the steel lots this card uses (never a block). */
src/modules/production/server/addlSupply.ts:2:// R93 – additional-supply lots (Puja 05-12-2026): a short supply caused by a wrong indent gets a lot on the ORIGINAL
src/modules/production/server/addlSupply.ts:4:// Its pieces run through the normal stages; entries are booked with the mark tagged "/<lot no>" so they never count
src/modules/production/server/addlSupply.ts:14:const NOT_SET_UP = 'Additional-supply lots are not set up on the server yet (migration 20261205200000_mapping_fix_additional_supply).';
src/modules/production/server/addlSupply.ts:32:export interface AddlLotView {
src/modules/production/server/addlSupply.ts:34:  lotNo: string;
src/modules/production/server/addlSupply.ts:50:/** Mark booked for a lot piece: never the plain BOM mark, so the order's BOM balance is not taken twice. */
src/modules/production/server/addlSupply.ts:51:export const lotMark = (markNo: string, lotNo: string) => `${markNo.trim().toUpperCase()}/${lotNo}`;
src/modules/production/server/addlSupply.ts:53:/** Create the lot (idempotent on order + invoice ref + cause): root cause from the original indent (prepared / approved by). */
src/modules/production/server/addlSupply.ts:54:export async function createAddlLot(i: AddlLotInput, user: { id: number | null; name: string }): Promise<{ id: number; lotNo: string; created: boolean }>
src/modules/production/server/addlSupply.ts:55:  if (!i.lines.length) throw new UserError('An additional-supply lot needs at least one mark short.');
src/modules/production/server/addlSupply.ts:59:    const ex = await prisma.$queryRaw<{ id: number; lot_no: string }[]>(sql`SELECT id, lot_no FROM additional_supply_lots WHERE order_id = ${i.orderId} A
src/modules/production/server/addlSupply.ts:60:    if (ex.length) return { id: ex[0].id, lotNo: ex[0].lot_no, created: false };
src/modules/production/server/addlSupply.ts:66:    const n = await tx.$queryRaw<{ n: number }[]>(sql`SELECT count(*)::int + 1 AS n FROM additional_supply_lots WHERE order_id = ${i.orderId}`);
src/modules/production/server/addlSupply.ts:67:    const lotNo = `AS-${o.poNumber.replace(/[^A-Za-z0-9-]/g, '')}-${n[0].n}`;
src/modules/production/server/addlSupply.ts:69:      INSERT INTO additional_supply_lots (lot_no, order_id, po_ref, mc_ref, invoice_ref, received_at, received_on, cause, cause_note, bom_rev, indent_id,
src/modules/production/server/addlSupply.ts:70:      VALUES (${lotNo}, ${i.orderId}, ${i.poRef ?? o.poNumber}, ${i.mcRef ?? null}, ${i.invoiceRef}, ${i.receivedAt ?? null}, ${i.receivedOn ?? null}::da
src/modules/production/server/addlSupply.ts:76:      await tx.$executeRaw(sql`INSERT INTO additional_supply_lot_lines (lot_id, mark_no, section_key, section_label, length_mm, qty_short, note) VALUES (
src/modules/production/server/addlSupply.ts:78:    await tx.editLog.create({ data: { tableName: 'additional_supply_lots', recordId: id, fieldName: 'ALL_FIELDS', oldValue: 'NONE (New Record)', newValue
src/modules/production/server/addlSupply.ts:79:    if (ind) await tx.editLog.create({ data: { tableName: 'rm_indents', recordId: ind.id, fieldName: 'root_cause', oldValue: null, newValue: `R93 ${i.cau
src/modules/production/server/addlSupply.ts:80:    return { id, lotNo, created: true };
src/modules/production/server/addlSupply.ts:84:/** Lots with progress (pieces cut against each line). */
src/modules/production/server/addlSupply.ts:85:export async function listAddlLots(orderId: number | null = null): Promise<AddlLotView[] | null> {
src/modules/production/server/addlSupply.ts:87:    const lots = await prisma.$queryRaw<{ id: number; lot_no: string; order_id: number; po_number: string; invoice_ref: string | null; cause: string; cau
src/modules/production/server/addlSupply.ts:88:      SELECT l.id, l.lot_no, l.order_id, o.po_number, l.invoice_ref, l.cause, l.cause_note, l.bom_rev, l.indent_no, l.indent_missing, l.indent_prepared_b
src/modules/production/server/addlSupply.ts:89:      FROM additional_supply_lots l JOIN orders o ON o.id = l.order_id ${orderId ? sql`WHERE l.order_id = ${orderId}` : sql``} ORDER BY l.id DESC`);
src/modules/production/server/addlSupply.ts:90:    if (!lots.length) return [];
src/modules/production/server/addlSupply.ts:91:    const lines = await prisma.$queryRaw<{ id: number; lot_id: number; mark_no: string; section_key: string; section_label: string | null; length_mm: num
src/modules/production/server/addlSupply.ts:92:      SELECT ll.id, ll.lot_id, ll.mark_no, ll.section_key, ll.section_label, ll.length_mm, ll.qty_short,
src/modules/production/server/addlSupply.ts:94:      FROM additional_supply_lot_lines ll WHERE ll.lot_id IN (${Prisma.join(lots.map((l) => l.id))}) ORDER BY ll.id`);
src/modules/production/server/addlSupply.ts:95:    return lots.map((l) => {
src/modules/production/server/addlSupply.ts:96:      const mine = lines.filter((x) => x.lot_id === l.id).map((x) => ({ id: x.id, markNo: x.mark_no, sectionKey: x.section_key, sectionLabel: x.section_l
src/modules/production/server/addlSupply.ts:97:      return { id: l.id, lotNo: l.lot_no, orderId: l.order_id, poNumber: l.po_number, invoiceRef: l.invoice_ref, cause: l.cause, causeNote: l.cause_note,
src/modules/production/server/addlSupply.ts:105: * Map a "to be mapped" production entry to a lot line (R95 source a/d): booked to the original order with the mark
src/modules/production/server/addlSupply.ts:106: * tagged by the lot, the source kept on the entry, the UNPLANNED flag cleared. Logged.
src/modules/production/server/addlSupply.ts:108:export async function mapEntryToLot(entryId: number, lotLineId: number, source: string, user: AuthUser) {
src/modules/production/server/addlSupply.ts:114:    let ln: { lot_no: string; order_id: number; mark_no: string; section_key: string; length_mm: number; qty_short: number }[];
src/modules/production/server/addlSupply.ts:116:      ln = await tx.$queryRaw(sql`SELECT l.lot_no, l.order_id, ll.mark_no, ll.section_key, ll.length_mm, ll.qty_short FROM additional_supply_lot_lines l
src/modules/production/server/addlSupply.ts:120:    if (!ln.length) throw new UserError('Lot line not found.');
src/modules/production/server/addlSupply.ts:122:    if (e.orderId && e.orderId !== L.order_id) throw new UserError('The lot is on another order than the entry.');
src/modules/production/server/addlSupply.ts:124:    const mark = lotMark(L.mark_no, L.lot_no);
src/modules/production/server/addlSupply.ts:126:      data: { orderId: L.order_id, entryDate: new Date(`${date}T00:00:00Z`), shift: e.shift ?? 'A', machineId: e.machineId, operation: e.operation, mark
src/modules/production/server/addlSupply.ts:128:    await tx.cardEntry.update({ where: { id: e.id }, data: { orderId: L.order_id, productionEntriesId: pe.id, mapStatus: 'MAPPED', mappedBy: user.name, 
src/modules/production/server/addlSupply.ts:129:    await tx.$executeRaw(sql`UPDATE production_entry SET addl_lot_line_id = ${lotLineId}, map_source = ${source} WHERE entry_id = ${e.id}`);
src/modules/production/server/addlSupply.ts:130:    await tx.dailyException.updateMany({ where: { kind: 'UNPLANNED', entryId: e.id, status: 'OPEN' }, data: { status: 'CLEARED', clearedByName: user.nam
src/modules/production/server/addlSupply.ts:131:    await tx.editLog.create({ data: { tableName: 'production_entry', recordId: e.id, fieldName: 'map_status', oldValue: e.mapStatus ?? 'NONE', newValue:
src/modules/production/server/addlSupply.ts:132:    return { entryId: e.id, note: `mapped to ${L.lot_no} ${L.mark_no}` };
src/modules/production/server/addlSupply.ts:147:/** Loss lines of a lot (material, cutting, galvanising, freight): amount null = rate missing in the master (shown "–"). */
src/modules/production/server/addlSupply.ts:148:export async function setLotCostLines(lotId: number, lines: { head: string; kg: number | null; rate: number | null; rateRef: string | null; amount: numb
src/modules/production/server/addlSupply.ts:151:      await tx.$executeRaw(sql`DELETE FROM additional_supply_cost_lines WHERE lot_id = ${lotId}`);
src/modules/production/server/addlSupply.ts:152:      for (const c of lines) await tx.$executeRaw(sql`INSERT INTO additional_supply_cost_lines (lot_id, head, kg, rate, rate_ref, amount, note) VALUES (
src/modules/production/server/addlSupply.ts:153:      await tx.editLog.create({ data: { tableName: 'additional_supply_lots', recordId: lotId, fieldName: 'cost_lines', oldValue: null, newValue: JSON.st
src/modules/production/server/dailyPlan.ts:36:import { stockMissingRows, type SmLot } from './stockMissing';
src/modules/production/server/dailyPlan.ts:110:    db.$queryRaw<{ orderId: number; d: string | null }[]>(sql`SELECT order_id AS "orderId", to_char(min(planning_date), 'YYYY-MM-DD') AS d FROM register_
src/modules/production/server/dailyPlan.ts:183:/** Bars in the plant per section + length (store stock, accepted lots) less bars on open daily plans. */
src/modules/production/server/dailyPlan.ts:190:  // Puja 07-12-2026: RM lots waiting for delete approval are on hold – never planned (store rows: heldIds()).
src/modules/production/server/dailyPlan.ts:191:  const delLots = await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(prisma, 'RM_LOT');
src/modules/production/server/dailyPlan.ts:192:  const [stock, lots, planned, cutClosed] = await Promise.all([
src/modules/production/server/dailyPlan.ts:196:    db.rmReceiptLot.findMany({ where: { sectionKey: { in: keys }, decision: { in: [...USABLE_DECISIONS] }, ...(delLots.length ? { id: { notIn: delLots } 
src/modules/production/server/dailyPlan.ts:199:    // Bars of received lots already cut on CLOSED plans (pieces cut / pieces per bar of the card) – they are gone.
src/modules/production/server/dailyPlan.ts:222:  const lotBars = new Map<string, number>();
src/modules/production/server/dailyPlan.ts:223:  for (const l of lots) lotBars.set(`${l.sectionKey}|${l.measuredLengthMm}`, (lotBars.get(`${l.sectionKey}|${l.measuredLengthMm}`) ?? 0) + l.nos);
src/modules/production/server/dailyPlan.ts:226:    if (lotBars.has(k)) lotBars.set(k, Math.max(0, lotBars.get(k)! - Number(c.bars)));
src/modules/production/server/dailyPlan.ts:228:  for (const [k, nos] of lotBars) {
src/modules/production/server/dailyPlan.ts:299:  // One row per section + order lot (user 04-12-2026): Plan now (bars available) / Ordered – awaiting / Missing,
src/modules/production/server/dailyPlan.ts:302:  const lots: SmLot[] = [];
src/modules/production/server/dailyPlan.ts:304:    const by = new Map<number, SmLot>();
src/modules/production/server/dailyPlan.ts:315:    lots.push(...[...by.values()].filter((e) => e.openPieces > 0));
src/modules/production/server/dailyPlan.ts:337:  const sm = await stockMissingRows(lots).catch(() => ({ rows: [], vendorChoices: [] }));
src/modules/production/server/dailyPlan.ts:338:  return { date: istToday(), kerfMm: s.kerfMm, minOffcutMm: s.minOffcutMm, endAllowanceMm: s.endAllowanceMm, sections: sections.sort((a, b) => a.label.lo
src/modules/production/server/dailyPlan.ts:574:  // A plan made from received material is regenerated with its own rules (order-wise cards, lot shares).
src/modules/production/server/dailyPlan.ts:1129:    FROM rm_receipt_lots rl JOIN rm_receipts r ON r.id = rl.receipt_id
src/modules/production/server/dailyPlan.ts:1145:          FROM rm_receipt_lots rl JOIN rm_receipts r ON r.id = rl.receipt_id
src/modules/production/server/dailyPlan.ts:1722: *    which also carries the opening balance of orders started before go-live (dispatch / DI / invoice, galv lots).
src/modules/production/server/dailyPlan.ts:1725: *  - Testing = lots passed ÷ lots ("Limits pending approval" until limits are approved), outside the chain.
src/modules/production/server/dailyPlan.ts:1738:    q<{ o: number; kg: number }>(sql`SELECT r.order_id AS o, coalesce(sum(l.wt_kg), 0)::float AS kg FROM rm_receipts r JOIN rm_receipt_lots l ON l.recei
src/modules/production/server/dailyPlan.ts:1777:  const { labLots, paramMaster } = await import('@/modules/qa/server/labLots');
src/modules/production/server/dailyPlan.ts:1821:      const l = await labLots(k, o.id).catch(() => null);
src/modules/production/server/dailyPlan.ts:1822:      lotsAll += l?.lots.length ?? 0;
src/modules/production/server/dailyPlan.ts:1823:      lotsPass += l?.lots.filter((x) => x.status === 'PASS').length ?? 0;
src/modules/production/server/dailyPlan.ts:2012: * manual cutting – user 05-12-2026: "only cut assigned lots in stock, remaining stages pending"). Source: order-level
src/modules/production/server/jobs.ts:13:import { lotShares } from '@/modules/rm/server/lotAllocationRead';
src/modules/production/server/jobs.ts:17:import { nablOpenLots } from '@/modules/qa/server/service';
src/modules/production/server/jobs.ts:25:// Stock-based production plan (Puja 28-11-2026): store stock first, then accepted receipt lots,
src/modules/production/server/jobs.ts:86: * only reservations whose source is gone (lot rejected / deleted, stock line short) are released,
src/modules/production/server/jobs.ts:97:    // Lots with a share for this order (Puja 06-12-2026, rm_lot_allocations): its own receipts' lots and lots received on
src/modules/production/server/jobs.ts:98:    // another order's receipt but allocated here; each lot only up to this order's bars. Read outside the transaction.
src/modules/production/server/jobs.ts:99:    const sharedIds = (await prisma.$queryRaw<{ lot_id: number }[]>`SELECT lot_id FROM rm_lot_allocations WHERE active AND order_id = ${orderId}`.catch(() => [
src/modules/production/server/jobs.ts:100:    // A lot still "pending mapping" only because the receipt's order cannot be planned (e.g. its BOM is a draft) but with
src/modules/production/server/jobs.ts:102:    // Puja 07-12-2026: lots waiting for delete approval are on hold – never planned / cut.
src/modules/production/server/jobs.ts:103:    const delLots = await (await import('@/modules/stores/server/entryDelete')).pendingDeleteIds(prisma, 'RM_LOT');
src/modules/production/server/jobs.ts:108:        ...(delLots.length ? [{ id: { notIn: delLots } }] : []),
src/modules/production/server/jobs.ts:111:    const usableAll = await tx.rmReceiptLot.findMany({ where: lotWhere, select: { id: true } });
src/modules/production/server/jobs.ts:112:    const shares = await lotShares(usableAll.map((l) => l.id));
src/modules/production/server/jobs.ts:114:    const usableLotIds = new Set(usableAll.filter((l) => (myBars.get(l.id) ?? 0) > 0).map((l) => l.id));
src/modules/production/server/jobs.ts:118:      (j.sourceType === 'RECEIPT' && (!j.sourceId || !usableLotIds.has(j.sourceId))) || (j.sourceType === 'STOCK' && (!j.sourceId || !stockNow.get(j.sourceId)
src/modules/production/server/jobs.ts:144:    const saveJob = async (src: { type: 'STOCK' | 'RECEIPT'; id: number; ref: string; location: string | null }, m: LotMapping) => {
src/modules/production/server/jobs.ts:230:      // Stock mapped to this order by hand (lot plan, e.g. LCC 30-11): only that stock is used, so the
src/modules/production/server/jobs.ts:250:      const m = r.lots[0];
src/modules/production/server/jobs.ts:257:    // 2. Accepted receipt lots (as decided by the receipt mapping), on what stock left over.
src/modules/production/server/jobs.ts:258:    const lots = await tx.rmReceiptLot.findMany({ where: lotWhere, include: { receipt: { select: { receiptNo: true } } }, orderBy: { id: 'asc' } });
src/modules/production/server/jobs.ts:259:    const usedLotBars = new Map<number, number>();
src/modules/production/server/jobs.ts:260:    for (const j of keep) if (j.sourceType === 'RECEIPT' && j.sourceId) usedLotBars.set(j.sourceId, (usedLotBars.get(j.sourceId) ?? 0) + j.bars);
src/modules/production/server/jobs.ts:261:    const free = lots.map((l) => ({ ...l, nos: Math.min(l.nos, myBars.get(l.id) ?? 0) - (usedLotBars.get(l.id) ?? 0) })).filter((l) => l.nos > 0);
src/modules/production/server/jobs.ts:266:      for (const m of r.lots) {
src/modules/production/server/jobs.ts:267:        const l = free.find((x) => x.id === m.lotId)!;
src/modules/production/server/jobs.ts:268:        await saveJob({ type: 'RECEIPT', id: l.id, ref: `GRN ${l.receipt.receiptNo} lot ${l.measuredLengthMm} mm x ${l.nos}`, location: null }, m);
src/modules/production/server/jobs.ts:332:  const nabl = await nablOpenLots(prisma, {
src/modules/production/server/jobs.ts:334:    rmLotIds: jobs.filter((j) => j.sourceType === 'RECEIPT' && j.sourceId).map((j) => j.sourceId!),
src/modules/production/server/jobs.ts:384:      nablFlag: !!j.sourceId && ((j.sourceType === 'STOCK' && nabl.stock.has(j.sourceId)) || (j.sourceType === 'RECEIPT' && nabl.rmLots.has(j.sourceId))),
src/modules/production/server/jobs.ts:462:          c.refs.add(`${j.jobNo} (${j.sourceType === 'STOCK' ? 'stock' : 'lot'} ${j.barLengthMm} mm)`);
src/modules/production/server/jobs.ts:672:  const [stock, stockJobs, lots, lotJobs] = await Promise.all([
src/modules/production/server/jobs.ts:675:    prisma.rmReceiptLot.findMany({ where: { decision: { in: [...USABLE_DECISIONS] }, receipt: { order: { cancelStatus: null } }, ...where }, include: { receip
src/modules/production/server/jobs.ts:683:  for (const l of lots) {
src/modules/production/server/jobs.ts:883:  // Puja 01-12-2026: a card using a steel lot without a traceable TC shows "NABL TEST TO BE ARRANGED"
src/modules/production/server/jobs.ts:885:  const nabl = await nablOpenLots(prisma, {
src/modules/production/server/jobs.ts:887:    rmLotIds: cards.filter((x) => x.job.sourceType === 'RECEIPT' && x.job.sourceId).map((x) => x.job.sourceId!),
src/modules/production/server/jobs.ts:890:    .filter((x) => x.job.sourceId && ((x.job.sourceType === 'STOCK' && nabl.stock.has(x.job.sourceId)) || (x.job.sourceType === 'RECEIPT' && nabl.rmLots.has(x
src/modules/production/server/jobs.ts:891:    .map((x) => `NABL TEST TO BE ARRANGED – ${x.job.sourceRef ?? `${x.job.sourceType.toLowerCase()} lot ${x.job.sourceId}`} (${x.job.order.poNumber})`);
src/modules/production/server/priority.ts:26:/** Forecast (worst lot) per order from the cockpit's delivery forecast; empty map when it cannot be computed. */
src/modules/production/server/receiptPlan.ts:12:import { lotShares } from '@/modules/rm/server/lotAllocationRead';
src/modules/production/server/receiptPlan.ts:17:import type { ApprovalNeed, LotDecisionRow, ReceiptLotRow, ReceiptPlanGroup, ReceiptPlanOrder, ReceiptPlanPreview } from '../dailyPlanTypes';
src/modules/production/server/receiptPlan.ts:21://  Receipts of a vendor in a date range -> their lots (OK lots first, then short / over lots decided Use / Debit note;
src/modules/production/server/receiptPlan.ts:22://  lots waiting for a decision and rejected lots are never planned) -> lot shares per order (lotShares; null = Free)
src/modules/production/server/receiptPlan.ts:97:        AND (EXISTS (SELECT 1 FROM register_planning_lots r WHERE r.order_id = o.id AND r.mc_date IS NOT NULL)
src/modules/production/server/receiptPlan.ts:130:    select: { id: true, receiptNo: true, receiptDate: true, supplier: true, orderId: true, order: { select: { poNumber: true } }, lots: { orderBy: { id
src/modules/production/server/receiptPlan.ts:133:  // Puja 07-12-2026: deleted lots are gone; lots waiting for delete approval are on hold (never planned).
src/modules/production/server/receiptPlan.ts:135:  const lotRows = receipts.flatMap((r) => r.lots.filter((l) => l.decision !== 'DELETED').map((l) => ({ r, l, cls: lotClass(l.decision, l.lengthStatus) 
src/modules/production/server/receiptPlan.ts:137:  const shares = await lotShares(usable.map((x) => x.l.id));
src/modules/production/server/receiptPlan.ts:138:  const groupsIn = groupReceiptBars(usable.map((x) => ({ lotId: x.l.id, sectionKey: x.l.sectionKey, measuredLengthMm: x.l.measuredLengthMm, cls: x.cls,
src/modules/production/server/receiptPlan.ts:374:  const lots: ReceiptLotRow[] = lotRows.map(({ r, l, cls }) => ({
src/modules/production/server/receiptPlan.ts:375:    lotId: l.id,
src/modules/production/server/receiptPlan.ts:390:  const waiting = lots.filter((l) => l.cls === 'WAITING');
src/modules/production/server/receiptPlan.ts:391:  if (waiting.length) warnings.push(`${waiting.length} lot(s) wait for a decision (Use / Debit note / Reject in Flags to Puja) – not planned until de
src/modules/production/server/receiptPlan.ts:395:    preview: { vendorId: p.vendorId, vendorName, from: p.from, to: p.to, planDate: o.planDate, receipts: receipts.length, lots, orders, groups: viewGro
src/modules/production/server/receiptPlan.ts:512:/** Received lots waiting for a decision (Flags to Puja): pending / vendor hold / short / over tolerance, not decided. */
src/modules/production/server/receiptPlan.ts:515:  const lots = await prisma.rmReceiptLot
src/modules/production/server/receiptPlan.ts:523:  const live = lots.filter((l) => !l.receipt.order.cancelStatus);
src/modules/production/server/receiptPlan.ts:528:    lotId: l.id,
src/modules/production/server/stockMissing.ts:10:// Daily Plan "Stock missing" (user 04-12-2026): one row per section + order lot – indent, PO ("Ordered to" from the
src/modules/production/server/stockMissing.ts:17:export interface SmLot { sectionKey: string; section: string; orderId: number; poNumber: string; client: string | null; deliveryDue: string | null; ope
src/modules/production/server/stockMissing.ts:28:export async function stockMissingRows(lots: SmLot[]): Promise<{ rows: SmRow[]; vendorChoices: string[] }> {
src/modules/production/server/stockMissing.ts:29:  if (!lots.length) return { rows: [], vendorChoices: [] };
src/modules/production/server/stockMissing.ts:30:  const orderIds = [...new Set(lots.map((l) => l.orderId))];
src/modules/production/server/stockMissing.ts:31:  const keys = [...new Set(lots.map((l) => l.sectionKey))];
src/modules/production/server/stockMissing.ts:35:  const [indentLines, receiptLots, history, quotesRaw, ov] = await Promise.all([
src/modules/production/server/stockMissing.ts:41:    prisma.rmReceiptLot.findMany({ where: { sectionKey: { in: keys, mode: 'insensitive' }, receipt: { orderId: { in: orderIds } }, decision: { not: 'RE
src/modules/production/server/stockMissing.ts:52:  for (const l of lots) sectionKg.set(up(l.sectionKey), (sectionKg.get(up(l.sectionKey)) ?? 0) + (l.openKg ?? 0));
src/modules/production/server/stockMissing.ts:54:  const rows: SmRow[] = lots.map((l) => {
src/modules/production/server/stockMissing.ts:59:    const receivedKg = receiptLots.filter((r) => r.receipt.orderId === l.orderId && up(r.sectionKey) === k).reduce((t, r) => t + Number(r.wtKg ?? 0), 0
src/modules/production/ui/DailyPlanPage.tsx:71:  const [lotFlags, setLotFlags] = useState<LotDecisionRow[]>([]);
src/modules/production/ui/DailyPlanPage.tsx:88:  const allLots = opts?.lots ?? [];
src/modules/production/ui/DailyPlanPage.tsx:97:  const lots = useMemo(() => filterRows(allLots, bf).filter((r) => !(r.tab === 'PLAN' && planned.has(`${r.poNumber}|${r.sectionKey}`))), [allLots, bf, pl
src/modules/production/ui/DailyPlanPage.tsx:99:  const planKeys = useMemo(() => new Set(lots.filter((r) => r.tab === 'PLAN').map((r) => r.sectionKey)), [lots]);
src/modules/production/ui/DailyPlanPage.tsx:106:    void lotsAwaitingDecisionAction().then((r) => r.success && setLotFlags(r.data));
src/modules/production/ui/DailyPlanPage.tsx:174:            {t === 'plan' ? 'Plan & cards' : t === 'report' ? 'Machine day report' : `Flags to Puja (${flags.length + lotFlags.length})`}
src/modules/production/ui/DailyPlanPage.tsx:192:          {opts && <PlanFilterBar rows={allLots} drafts={opts.draftBomRows ?? []} f={bf} setF={setBf} shown={lots.length + drafts.length} total={allLots
src/modules/production/ui/DailyPlanPage.tsx:214:                        const row = l.orderId ? allLots.find((r) => r.orderId === l.orderId && r.sectionKey === l.sectionKey) : null;
src/modules/production/ui/DailyPlanPage.tsx:243:                            const row = l.orderId ? allLots.find((r) => r.orderId === l.orderId && r.sectionKey === l.sectionKey) : null;
src/modules/production/ui/DailyPlanPage.tsx:269:              rows={lots}
src/modules/production/ui/DailyPlanPage.tsx:506:          <LotDecisions rows={lotFlags} admin={admin} onDone={(ok, text) => (setMsg({ tone: ok ? 'green' : 'red', text }), ok && load())} />
src/modules/production/ui/PlanBoard.tsx:137:      { key: 'why', label: 'Why', cell: (r) => (r.reason === 'ALL_ON_PLANS' ? 'All bars already on open plans' : 'No bar in store / accepted lots') },
src/modules/production/ui/ProductionPlanView.tsx:217:          Store stock (offcuts and spare bars) first, then accepted RM lots, then new RM. Operations of each mark come from its approved drawing; a
src/modules/production/ui/ReceiptPlan.tsx:110:  const waiting = pv?.lots.filter((l) => l.cls === 'WAITING') ?? [];
src/modules/production/ui/ReceiptPlan.tsx:125:        {pv && <span className="text-xs text-slate-600">{pv.receipts} receipt(s) · {pv.lots.length} lot(s) · cards dated {dmy(pv.planDate)}</span>}
src/modules/production/ui/ReceiptPlan.tsx:131:          <summary className="cursor-pointer text-xs font-semibold">Lots received ({pv.lots.length}{waiting.length ? ` · ${waiting.length} waiting for a 
src/modules/production/ui/ReceiptPlan.tsx:135:              {pv.lots.map((l) => (
src/modules/production/ui/ReceiptPlan.tsx:136:                <tr key={l.lotId} className={`border-t ${l.cls === 'WAITING' ? 'bg-amber-50' : l.cls === 'REJECTED' ? 'bg-rose-50 text-slate-500' : ''}`}>
src/modules/production/ui/ReceiptPlan.tsx:232:/** Flags to Puja: received lots waiting for a decision (Use / Debit note / Reject) + short-bar suggestion. */
src/modules/production/ui/ReceiptPlan.tsx:236:    const remark = window.prompt(`${d === 'USE' ? 'Use' : d === 'DEBIT_NOTE' ? 'Debit note' : 'Reject'} – lot ${r.section} ${r.measuredLengthMm} mm × $
src/modules/production/ui/ReceiptPlan.tsx:240:    const res = await decideLotAction(r.lotId, d, remark);
src/modules/production/ui/ReceiptPlan.tsx:242:    onDone(res.success, res.success ? `Lot ${r.receiptNo} ${r.section}: ${d.replace('_', ' ').toLowerCase()}.` : res.error);
src/modules/production/ui/ReceiptPlan.tsx:246:      <h3 className="mb-1 font-semibold">Received lots – decision needed ({rows.length})</h3>
src/modules/production/ui/ReceiptPlan.tsx:247:      {!rows.length && <p className="text-xs text-slate-500">No lot waiting for a decision.</p>}
src/modules/production/ui/ReceiptPlan.tsx:253:              <tr key={r.lotId} className="border-t align-top">
src/modules/production/ui/ReceiptPlan.tsx:276:      <p className="mt-1 text-xs text-slate-500">Until a lot is decided the planner uses the OK lots first; undecided lots are never on a cutting plan.</p
src/modules/purchase/server/rolling.ts:321: * received-material plan: OK lots first, measured bars, order priority) – they stay Draft for approval / release.
src/modules/purchase/server/section.ts:190:        FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id LEFT JOIN section_master sm ON sm.section_key = l.section_key
src/modules/purchase/server/section.ts:341:/** Bought-out receipt (qty received to date) – RM lines take their receipts from the GRN lots. */
src/modules/qa/server/dossier.ts:7:import { LOT_TYPE_LABEL, STAGES, columnsFor, formDef, formNoFor, type QaLotType } from '@/lib/qa/forms';
src/modules/qa/server/dossier.ts:10:import { orderLots } from './service';
src/modules/qa/server/dossier.ts:127:    `Date ${dmy(r.recordDate)} · ${LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType}: ${r.lotLabel ?? ''}${r.markNo ? ` · mark ${r.markNo}` : ''}${r.reportNo 
src/modules/qa/server/dossier.ts:143:  const [order, qap, lots] = await Promise.all([
src/modules/qa/server/dossier.ts:146:    orderLots(prisma, orderId),
src/modules/qa/server/dossier.ts:148:  const stockIds = lots.stockLots.map((s) => s.id);
src/modules/qa/server/dossier.ts:151:      where: { voidedAt: null, OR: [{ orderId }, ...(stockIds.length ? [{ lotType: 'STOCK', lotId: { in: stockIds } }] : [])] },
src/modules/qa/server/dossier.ts:158:  const mine = (r: Rec) => r.lotType === 'ORDER' || (r.lotType === 'CONSIGNMENT' && r.lotId === dispatchId);
src/modules/qa/server/dossier.ts:163:    final: of(['FINAL']).filter((r) => mine(r) || r.lotType === 'GALV_LOT'),
src/modules/qa/server/dossier.ts:222:      ['NCR no.', 'Raised', 'Lot / mark', 'Defect', 'Disposition', 'Root cause', 'Corrective action', 'Closed'],
src/modules/qa/server/dossier.ts:226:        `${x.lotLabel ?? ''}${x.markNo ? ` / ${x.markNo}` : ''}`,
src/modules/qa/server/labLots.ts:9:import { PARAMS, RESULT_LABEL, judge, limitRemark, lotNo, lotSamples, overall, weeklyLots, type ParamLimit, type ParamResult, type ProdEntry, type TestKind, type Wee
src/modules/qa/server/labLots.ts:11:// Chemical / mechanical tests on weekly production lots (user 05-12-2026; migration 20261205120000_lab_tests).
src/modules/qa/server/labLots.ts:12:// Lots are worked out from the cutting entries (production_entries) by ISO week – past weeks and the running week
src/modules/qa/server/labLots.ts:57:export interface LotView extends WeekLot { lotNo: string; kind: TestKind; heats: string[];
src/modules/qa/server/labLots.ts:58:  /** No confirmed mill TC for the lot's own heat(s): NABL / in-house test to be arranged. */
src/modules/qa/server/labLots.ts:61:type Res = { lot_no: string; sample_no: string; param: string; value: number; result: string; source: string; entered_by: string | null; entered_at: Date };
src/modules/qa/server/labLots.ts:62:type Smp = { lot_no: string; sample_no: string; result: string; ncr_id: number | null; decided_by: string | null; decided_at: Date };
src/modules/qa/server/labLots.ts:67:      prisma.$queryRaw<Res[]>(Prisma.sql`SELECT lot_no, sample_no, param, value::float AS value, result, source, entered_by, entered_at FROM lab_test_results WHERE 
src/modules/qa/server/labLots.ts:68:      prisma.$queryRaw<Smp[]>(Prisma.sql`SELECT lot_no, sample_no, result, ncr_id, decided_by, decided_at FROM lab_test_samples WHERE kind = ${kind}`),
src/modules/qa/server/labLots.ts:76:/** Every weekly lot (past + running) with its samples, results and status. */
src/modules/qa/server/labLots.ts:77:export async function labLots(kind: TestKind, orderId: number | null = null): Promise<{ lots: LotView[]; setUp: boolean; masterSetUp: boolean; today: string }> {
src/modules/qa/server/labLots.ts:85:  const [sm, lots, master, st] = await Promise.all([
src/modules/qa/server/labLots.ts:87:    prisma.rmReceiptLot.findMany({ where: { sectionKey: { in: keys }, heatNo: { not: null } }, select: { id: true, sectionKey: true, heatNo: true, receipt: { select
src/modules/qa/server/labLots.ts:96:  const allHeats = [...new Set(lots.map((l) => l.heatNo!))];
src/modules/qa/server/labLots.ts:104:  const supplierOfReceipt = new Map(lots.map((l) => [l.receipt.id, l.receipt.supplier]));
src/modules/qa/server/labLots.ts:105:  // Backward trace production → receipt lot → heat: the order's OWN receipt lots of the section (never another order's).
src/modules/qa/server/labLots.ts:106:  const heatsFor = (oid: number, key: string) => [...new Set(lots.filter((l) => l.sectionKey === key && l.receipt.orderId === oid).map((l) => l.heatNo!))];
src/modules/qa/server/labLots.ts:107:  // Reference only (no TC for this lot): the latest confirmed mill TC of the same section from a previous purchase.
src/modules/qa/server/labLots.ts:109:    const other = lots.filter((l) => l.sectionKey === key && l.receipt.orderId !== oid).sort((a, b) => b.receipt.receiptDate.getTime() - a.receipt.receiptDate.getT
src/modules/qa/server/labLots.ts:124:  const out: LotView[] = [];
src/modules/qa/server/labLots.ts:125:  for (const w of weeklyLots(entries, today)) {
src/modules/qa/server/labLots.ts:130:    const ln = lotNo(kind, w.year, w.week, w.orderId, w.sectionKey);
src/modules/qa/server/labLots.ts:144:        : `No mill TC for this lot – NABL test to be arranged${ref ? ` · Reference – previous purchase, ${tcLabel(ref)}, not this material` : ''}`;
src/modules/qa/server/labLots.ts:152:      const lab = st.res.filter((r) => r.lot_no === ln && r.sample_no === s.sampleNo);
src/modules/qa/server/labLots.ts:153:      const smp = st.smp.find((x) => x.lot_no === ln && x.sample_no === s.sampleNo) ?? null;
src/modules/qa/server/labLots.ts:176:    const status: LotView['status'] = samples.some((s) => s.status === 'FAIL') ? 'FAIL' : samples.length && samples.every((s) => s.status === 'PASS') ? 'PASS' : 'O
src/modules/qa/server/labLots.ts:178:    out.push({ ...w, lotNo: ln, kind, heats, nablPending, grade, thk, type, samples, status, limits });
src/modules/qa/server/labLots.ts:180:  return { lots: out, setUp: st.setUp, masterSetUp: master.setUp, today };
src/modules/qa/server/labLots.ts:184:export async function saveLabSample(kind: TestKind, lot: string, sampleNo: string, input: Record<string, unknown>, user: AuthUser): Promise<string> {
src/modules/qa/server/labLots.ts:185:  const orderId = Number(lot.split('-')[3]);
src/modules/qa/server/labLots.ts:186:  const { lots, setUp } = await labLots(kind, Number.isInteger(orderId) && orderId > 0 ? orderId : null);
src/modules/qa/server/labLots.ts:188:  const l = lots.find((x) => x.lotNo === lot);
src/modules/qa/server/labLots.ts:189:  if (!l) throw new UserError(`Lot ${lot} not found.`);
src/modules/qa/server/labLots.ts:191:  if (!s) throw new UserError(`Sample ${sampleNo} not found in ${lot}.`);
src/modules/qa/server/labLots.ts:206:    const n = (await raiseNcr(l.orderId, { lotType: 'ORDER', markNo: s.markNo, stage: kind === 'CHEM' ? 'CHEMICAL_TEST' : 'MECHANICAL_TEST', defect: `${kind === 'C
src/modules/qa/server/labLots.ts:211:      await tx.$executeRaw(Prisma.sql`INSERT INTO lab_test_results (kind, lot_no, sample_no, order_id, section_key, mark_no, heat_no, param, value, unit, result, m
src/modules/qa/server/labLots.ts:212:        VALUES (${kind}, ${lot}, ${sampleNo}, ${l.orderId}, ${l.sectionKey}, ${s.markNo}, ${s.heatNo}, ${x.p.param}, ${x.v}, ${x.p.master?.unit ?? null}, ${x.r}, $
src/modules/qa/server/labLots.ts:214:    await tx.$executeRaw(Prisma.sql`INSERT INTO lab_test_samples (kind, lot_no, sample_no, order_id, heat_no, result, ncr_id, decided_by)
src/modules/qa/server/labLots.ts:215:      VALUES (${kind}, ${lot}, ${sampleNo}, ${l.orderId}, ${s.heatNo}, ${ov}, ${ncrId}, ${user.name})
src/modules/qa/server/labLots.ts:216:      ON CONFLICT (kind, lot_no, sample_no) DO UPDATE SET result = EXCLUDED.result, ncr_id = coalesce(EXCLUDED.ncr_id, lab_test_samples.ncr_id), decided_by = EXCLU
src/modules/qa/server/labLots.ts:217:    await tx.editLog.create({ data: { tableName: 'lab_test_results', recordId: l.orderId, fieldName: `${lot} ${sampleNo}`, oldValue: null, newValue: `${vals.map((x
src/modules/qa/server/labLots.ts:219:  return `${lot} ${sampleNo}: ${ov === 'FAIL' ? 'FAIL – NCR raised to Admin; the lot is blocked from the inspection offer until the NCR is closed' : ov === 'PASS
src/modules/qa/server/labLots.ts:258: * Internal TC feed (backend): per order, Pass results lot-wise and heat-wise (lot no., values, test date, tested
src/modules/qa/server/labLots.ts:259: * by, source), and the marks whose lot is not yet tested ("Test pending" – the TC cannot be final).
src/modules/qa/server/labLots.ts:261:export async function itcLabFeed(orderId: number): Promise<{ rows: { kind: TestKind; lotNo: string; section: string; heat: string | null; marks: string; values: st
src/modules/qa/server/labLots.ts:265:    const { lots } = await labLots(kind, orderId).catch(() => ({ lots: [] as LotView[] }));
src/modules/qa/server/labLots.ts:266:    for (const l of lots) {
src/modules/qa/server/labLots.ts:271:      for (const s of l.samples) rows.push({ kind, lotNo: l.lotNo, section: l.sectionLabel, heat: s.heatNo, marks: l.marks.map((m) => `${m.markNo} × ${m.pcs}`).jo
src/modules/qa/server/phase2.ts:8:import { LOT_TYPE_LABEL, type QaLotType, type QaStage } from '@/lib/qa/forms';
src/modules/qa/server/phase2.ts:23:  type SamplingLot,
src/modules/qa/server/phase2.ts:31:import { orderLots } from './service';
src/modules/qa/server/phase2.ts:35:type OrderLots = Awaited<ReturnType<typeof orderLots>>;
src/modules/qa/server/phase2.ts:172:  rec: { orderId: number; recordId: number; lotType: string; lotId: number | null; lotLabel: string; stage: string | null; markNo: string | null; recordDate: Date }
src/modules/qa/server/phase2.ts:185:        lotType: rec.lotType,
src/modules/qa/server/phase2.ts:186:        lotId: rec.lotId,
src/modules/qa/server/phase2.ts:187:        lotLabel: rec.lotLabel,
src/modules/qa/server/phase2.ts:206:  ev: { orderId: number; lotType: string; lotId: number | null; lotLabel: string; markNo: string | null; sl: string; eventDate: Date },
src/modules/qa/server/phase2.ts:219:      lotType: ev.lotType,
src/modules/qa/server/phase2.ts:220:      lotId: ev.lotId,
src/modules/qa/server/phase2.ts:221:      lotLabel: ev.lotLabel,
src/modules/qa/server/phase2.ts:248:  const lotType = (str(input.lotType, 20) ?? 'ORDER') as QaLotType;
src/modules/qa/server/phase2.ts:249:  if (!(lotType in LOT_TYPE_LABEL)) throw new UserError('Pick the lot.');
src/modules/qa/server/phase2.ts:252:    let lotId: number | null = null;
src/modules/qa/server/phase2.ts:253:    let lotLabel = 'Whole order';
src/modules/qa/server/phase2.ts:254:    if (lotType !== 'ORDER') {
src/modules/qa/server/phase2.ts:255:      const lots = await orderLots(tx, orderId);
src/modules/qa/server/phase2.ts:256:      const pool = { RM_LOT: lots.rmLots, STOCK: lots.stockLots, FAB_LOT: lots.fabLots, GALV_LOT: lots.galvLots, CONSIGNMENT: lots.consignments }[lotType];
src/modules/qa/server/phase2.ts:257:      const lot = pool.find((l) => l.id === Number(input.lotId));
src/modules/qa/server/phase2.ts:258:      if (!lot) throw new UserError(`Pick the ${LOT_TYPE_LABEL[lotType].toLowerCase()} of this order.`);
src/modules/qa/server/phase2.ts:259:      lotId = lot.id;
src/modules/qa/server/phase2.ts:260:      lotLabel = lot.label;
src/modules/qa/server/phase2.ts:264:      data: { ncrNo, orderId, lotType, lotId, lotLabel, markNo: up(str(input.markNo, 100)) || null, stage: str(input.stage, 40), raisedDate, defect, auto: false, cr
src/modules/qa/server/phase2.ts:266:    await audit(tx, user, 'qa_ncrs', row.id, 'ALL_FIELDS', 'NONE (New Record)', { ncrNo, defect, lotType, lotId });
src/modules/qa/server/phase2.ts:329:    lotType: r.lotType,
src/modules/qa/server/phase2.ts:330:    lotLabel: r.lotLabel,
src/modules/qa/server/phase2.ts:365:/** Sampling lots of an order: pieces, pieces per stage (from the routing) and heats. */
src/modules/qa/server/phase2.ts:366:async function samplingLots(orderId: number, lots: OrderLots): Promise<SamplingLot[]> {
src/modules/qa/server/phase2.ts:378:    const h = new Set(lots.rmLots.filter((l) => l.heatNo && l.marks.some((m) => set.has(m))).map((l) => up(l.heatNo)));
src/modules/qa/server/phase2.ts:383:    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces, heats: 1 })),
src/modules/qa/server/phase2.ts:384:    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines), piecesByStage: byStage(l.lines), heat
src/modules/qa/server/phase2.ts:385:    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines), heats: heatsFor(l.marks) })),
src/modules/qa/server/phase2.ts:386:    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces, heats: 1 })),
src/modules/qa/server/phase2.ts:394:  lots: OrderLots,
src/modules/qa/server/phase2.ts:395:  records: { form: string; stage: string | null; lotType: string; lotId: number | null; markNo: string | null; data: Prisma.JsonValue }[],
src/modules/qa/server/phase2.ts:398:  const ncrs = await db.qaNcr.findMany({ where: { orderId, status: 'OPEN' }, select: { id: true, ncrNo: true, status: true, lotType: true, lotId: true, lotLabel: tr
src/modules/qa/server/phase2.ts:399:  const allLots = [...lots.rmLots.map((l) => ['RM_LOT', l] as const), ...lots.stockLots.map((l) => ['STOCK', l] as const), ...lots.fabLots.map((l) => ['FAB_LOT', l]
src/modules/qa/server/phase2.ts:400:  const flags: QaFlag[] = ncrFlags(ncrs, (t, id) => allLots.find(([lt, l]) => lt === t && l.id === id)?.[1].marks ?? []);
src/modules/qa/server/phase2.ts:402:  const [lines, sl] = await Promise.all([loadCheckLines(db), samplingLots(orderId, lots)]);
src/modules/qa/server/phase2.ts:403:  const recs: SamplingRecord[] = records.map((r) => ({ form: r.form, stage: r.stage, lotType: r.lotType, lotId: r.lotId, markNo: r.markNo, rows: ((r.data as { rows?
src/modules/qa/server/phase2.ts:444:// ------------------------------------------------------------------ 4.1 release per fab lot
src/modules/qa/server/phase2.ts:465:/** Galvanising OUT challan guard (hold point 4.1): order-level release, else releases per fab lot must cover the challan. */
src/modules/qa/server/phase2.ts:475:      .join(', ')}${short.length > 8 ? ` +${short.length - 8} more` : ''}. Record the 4.1 release for this fab lot on the order's "QA records & compliance" tab (or 
src/modules/qa/server/phase2.ts:492:/** Record a 4.1 release for one fab lot (marks + pieces). */
src/modules/qa/server/service.ts:8:import { computeFlags, groupByLot, nablOpen, type FlagInput, type FlagRecord, type QaFlag } from '@/lib/qa/flags';
src/modules/qa/server/service.ts:9:import { LOT_TYPE_LABEL, QA_FORMS, STAGES, calibrationStatus, columnsFor, formDef, formNoFor, instrumentProblems, type QaLotType } from '@/lib/qa/forms';
src/modules/qa/server/service.ts:35:  lotType: QaLotType;
src/modules/qa/server/service.ts:41:/** Lots of one order (and the store-stock lots its jobs use), with the marks each one holds. */
src/modules/qa/server/service.ts:42:export async function orderLots(db: Db, orderId: number) {
src/modules/qa/server/service.ts:47:      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id
src/modules/qa/server/service.ts:60:    rmLots: rm.map((l) => ({ id: l.id, hasTc: l.hasTc, pieces: Number(l.nos) || 0, heatNo: l.heatNo, label: `Receipt ${l.receiptNo} · ${l.section} ${l.len} mm × $
src/modules/qa/server/service.ts:61:    stockLots: stock.map((s) => ({ id: s.id, label: `Stock #${s.id} · ${s.section} ${s.lengthMm} mm × ${s.qty} (${s.kind.toLowerCase()})${s.location ? ` · ${s.lo
src/modules/qa/server/service.ts:62:    fabLots: galv.filter((g) => g.direction === 'OUT').map((g) => ({ id: g.id, label: `Fab lot – galv challan ${g.challanNo} (${ymd(g.challanDate)})`, marks: [...
src/modules/qa/server/service.ts:63:    galvLots: galv.filter((g) => g.direction === 'IN').map((g) => ({ id: g.id, label: `GI lot – challan ${g.challanNo} (${ymd(g.challanDate)})${g.jobWorker ? ` ·
src/modules/qa/server/service.ts:72:      OR: [{ orderId }, ...(stockIds.length ? [{ lotType: 'STOCK', lotId: { in: stockIds } }] : [])],
src/modules/qa/server/service.ts:78:const toFlagRecord = (r: { form: string; lotType: string; lotId: number | null; stage: string | null; markNo: string | null; fileKey: string | null; result: string 
src/modules/qa/server/service.ts:80:  lotType: r.lotType,
src/modules/qa/server/service.ts:81:  lotId: r.lotId,
src/modules/qa/server/service.ts:93:/** Open TO BE ARRANGED flags of one order (with its lots and records). */
src/modules/qa/server/service.ts:95:  const [lots, qap, bo, instruments] = await Promise.all([
src/modules/qa/server/service.ts:96:    orderLots(db, orderId),
src/modules/qa/server/service.ts:103:  const records = await recordsFor(db, orderId, lots.stockLots.map((s) => s.id));
src/modules/qa/server/service.ts:106:    ...lots,
src/modules/qa/server/service.ts:113:  const p2 = await phase2Flags(db, orderId, lots, records, !!qap);
src/modules/qa/server/service.ts:115:  const pf = await paramFlags(db, orderId, lots);
src/modules/qa/server/service.ts:116:  return { flags: [...computeFlags(input), ...p2.flags, ...pf.flags], lots, records, hasQap: !!qap, sampling: p2.sampling };
src/modules/qa/server/service.ts:119:/** Lot ids with an open "NABL TEST TO BE ARRANGED" flag (store stock / receipt screens, job cards). */
src/modules/qa/server/service.ts:120:export async function nablOpenLots(db: Db, q: { stockIds?: number[]; rmLotIds?: number[] }) {
src/modules/qa/server/service.ts:122:  const rmLotIds = [...new Set(q.rmLotIds ?? [])];
src/modules/qa/server/service.ts:124:    stockIds.length || rmLotIds.length
src/modules/qa/server/service.ts:129:            OR: [...(stockIds.length ? [{ lotType: 'STOCK', lotId: { in: stockIds } }] : []), ...(rmLotIds.length ? [{ lotType: 'RM_LOT', lotId: { in: rmLotIds } }
src/modules/qa/server/service.ts:131:          select: { form: true, lotType: true, lotId: true, stage: true, markNo: true, fileKey: true, result: true },
src/modules/qa/server/service.ts:134:    rmLotIds.length
src/modules/qa/server/service.ts:135:      ? db.$queryRaw<{ id: number; hasTc: boolean }[]>(sql`SELECT l.id, (r.mill_tc_key IS NOT NULL) AS "hasTc" FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = 
src/modules/qa/server/service.ts:141:    stock: new Set(stockIds.filter((id) => nablOpen(false, fr.filter((r) => r.lotType === 'STOCK' && r.lotId === id)))),
src/modules/qa/server/service.ts:142:    rmLots: new Set(rmLotIds.filter((id) => nablOpen(tc.get(id) ?? false, fr.filter((r) => r.lotType === 'RM_LOT' && r.lotId === id)))),
src/modules/qa/server/service.ts:146:/** The order's compliance view: lot-wise TO BE ARRANGED list, hold points, records, lot options. */
src/modules/qa/server/service.ts:150:  const { flags, lots, records, hasQap, sampling } = await orderQaFlags(prisma, orderId);
src/modules/qa/server/service.ts:163:  const lotOptions: LotOption[] = [
src/modules/qa/server/service.ts:164:    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as const, id: l.id, label: l.label, marks: l.marks })),
src/modules/qa/server/service.ts:165:    ...lots.stockLots.map((l) => ({ lotType: 'STOCK' as const, id: l.id, label: l.label, marks: l.marks })),
src/modules/qa/server/service.ts:166:    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as const, id: l.id, label: l.label, marks: l.marks })),
src/modules/qa/server/service.ts:167:    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as const, id: l.id, label: l.label, marks: l.marks })),
src/modules/qa/server/service.ts:168:    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as const, id: l.id, label: l.label, marks: l.marks })),
src/modules/qa/server/service.ts:175:    groups: groupByLot(flags),
src/modules/qa/server/service.ts:177:    lotOptions,
src/modules/qa/server/service.ts:181:    consignments: lots.consignments.map((c) => ({ id: c.id, label: c.label })),
src/modules/qa/server/service.ts:190:      lotType: r.lotType,
src/modules/qa/server/service.ts:191:      lotTypeLabel: LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType,
src/modules/qa/server/service.ts:192:      lotLabel: r.lotLabel,
src/modules/qa/server/service.ts:226:/** Shop floor / QA: add an inspection / test record against an order lot. Closes the matching flag. */
src/modules/qa/server/service.ts:230:  const lotType = String(input.lotType ?? form.lotTypes[0]) as QaLotType;
src/modules/qa/server/service.ts:231:  if (!form.lotTypes.includes(lotType)) throw new UserError(`${form.title} is recorded against: ${form.lotTypes.map((t) => LOT_TYPE_LABEL[t]).join(' / ')}.`);
src/modules/qa/server/service.ts:255:    const lots = await orderLots(tx, orderId);
src/modules/qa/server/service.ts:256:    let lotId: number | null = null;
src/modules/qa/server/service.ts:257:    let lotLabel = 'Whole order';
src/modules/qa/server/service.ts:258:    if (lotType !== 'ORDER') {
src/modules/qa/server/service.ts:259:      lotId = Number(input.lotId);
src/modules/qa/server/service.ts:260:      const pool = { RM_LOT: lots.rmLots, STOCK: lots.stockLots, FAB_LOT: lots.fabLots, GALV_LOT: lots.galvLots, CONSIGNMENT: lots.consignments }[lotType];
src/modules/qa/server/service.ts:261:      const lot = pool.find((l) => l.id === lotId);
src/modules/qa/server/service.ts:262:      if (!lot) throw new UserError(`Pick the ${LOT_TYPE_LABEL[lotType].toLowerCase()} of this order.`);
src/modules/qa/server/service.ts:263:      lotLabel = lot.label;
src/modules/qa/server/service.ts:271:        lotType,
src/modules/qa/server/service.ts:272:        lotId,
src/modules/qa/server/service.ts:273:        lotLabel,
src/modules/qa/server/service.ts:288:    await audit(tx, user, 'qa_records', row.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, form: form.key, lotType, lotId, stage, result, file: !!key });
src/modules/qa/server/service.ts:292:      ? await raiseAutoNcrs(tx, { orderId, recordId: row.id, lotType, lotId, lotLabel, stage, markNo: str(input.markNo, 100), recordDate }, violations, user)
src/modules/qa/server/service.ts:376:  return getOrderParams(orderId, await orderLots(prisma, orderId));
src/modules/qa/server/service.ts:380:  return addInspectionEvent(orderId, input, await orderLots(prisma, orderId), raiseEventNcr, user);
src/modules/qa/ui/CheckLinesPage.tsx:34:  if (l.sampling === 'PER_LOT') return `${l.sampleN ?? 1} per lot`;
src/modules/qa/ui/CheckLinesPage.tsx:83:            Every reading of a QA record is checked against its line: outside the limit = automatic NCR (F-10), which blocks the lot&apos;s inspection call unti
src/modules/qa/ui/NcrRegister.tsx:10:import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
src/modules/qa/ui/NcrRegister.tsx:19: * raise NCRs automatically; open NCRs block the lot's inspection call until closed.
src/modules/qa/ui/NcrRegister.tsx:21:export function NcrRegister({ orderId, role, lotOptions, onChanged }: { orderId?: number; role: string; lotOptions?: LotOption[]; onChanged?: () => void }) {
src/modules/qa/ui/NcrRegister.tsx:47:          <p className="text-xs text-slate-500">Raised automatically when a reading is outside its acceptance limit (QA check lines). An open NCR blocks the inspec
src/modules/qa/ui/NcrRegister.tsx:67:              {['NCR no.', ...(orderId ? [] : ['Order']), 'Raised', 'Lot', 'Mark', 'Defect', 'Disposition', 'Root cause / action', 'Status', ''].map((h) => (
src/modules/qa/ui/NcrRegister.tsx:88:                <td className="px-3 py-2">{LOT_TYPE_LABEL[r.lotType as QaLotType] ?? r.lotType}<div className="text-slate-400">{r.lotLabel}</div></td>
src/modules/qa/ui/NcrRegister.tsx:120:      {raising && orderId && <RaiseNcrModal orderId={orderId} lotOptions={lotOptions ?? []} onClose={() => setRaising(false)} onSaved={async () => { setRaising(fa
src/modules/qa/ui/NcrRegister.tsx:179:function RaiseNcrModal({ orderId, lotOptions, onClose, onSaved }: { orderId: number; lotOptions: LotOption[]; onClose: () => void; onSaved: () => void }) {
src/modules/qa/ui/NcrRegister.tsx:180:  const [v, setV] = useState({ lot: 'ORDER:', markNo: '', defect: '', raisedDate: today() });
src/modules/qa/ui/NcrRegister.tsx:190:          const [lotType, lotId] = v.lot.split(':');
src/modules/qa/ui/NcrRegister.tsx:192:          const r = await raiseNcrAction(orderId, { lotType, lotId, markNo: v.markNo, defect: v.defect, raisedDate: v.raisedDate });
src/modules/qa/ui/NcrRegister.tsx:199:          <label className={labelCls} htmlFor="rn-lot">Lot</label>
src/modules/qa/ui/NcrRegister.tsx:200:          <select id="rn-lot" className={fieldCls} value={v.lot} onChange={set('lot')}>
src/modules/qa/ui/NcrRegister.tsx:202:            {lotOptions.map((l) => (
src/modules/qa/ui/NcrRegister.tsx:203:              <option key={`${l.lotType}:${l.id}`} value={`${l.lotType}:${l.id}`}>{LOT_TYPE_LABEL[l.lotType]} – {l.label}</option>
src/modules/qa/ui/QaComplianceTab.tsx:10:import { LOT_TYPE_LABEL, QA_FORMS, STAGES, STAGE_FORM_NO, columnsFor, coatingMean, formDef, instrumentUsable, type QaFormKey, type QaLotType } from '@/lib/qa/f
src/modules/qa/ui/QaComplianceTab.tsx:30: * Order page "QA records" tab = the order's compliance view (Puja 01-12-2026): the lot-wise list of
src/modules/qa/ui/QaComplianceTab.tsx:38:  const [adding, setAdding] = useState<{ form: QaFormKey; lotType?: QaLotType; lotId?: number } | null>(null);
src/modules/qa/ui/QaComplianceTab.tsx:58:          This order has no QAP yet: only the NABL / mill TC flags of its steel lots are shown. Generate the QAP (QAP tab) to track all records.
src/modules/qa/ui/QaComplianceTab.tsx:64:        note="Production is not blocked: material moves on with the flag showing. The inspection call / offer cannot be raised for a lot that still has an open
src/modules/qa/ui/QaComplianceTab.tsx:76:                  onClick={() => setAdding({ form: quickForm(f.closesWith)!, lotType: g.lotType, lotId: g.lotId ?? undefined })}
src/modules/qa/ui/QaComplianceTab.tsx:78:                  Close: {f.label.replace(' TO BE ARRANGED', '')} · {g.lotLabel.slice(0, 40)}
src/modules/qa/ui/QaComplianceTab.tsx:97:              <span className={h.releasedDate ? 'text-emerald-700' : 'font-semibold text-rose-700'}>{h.releasedDate ? `released ${h.releasedDate}` : h.sl === '
src/modules/qa/ui/QaComplianceTab.tsx:105:      <NcrRegister key={view.ncrs.map((n) => `${n.id}:${n.status}`).join(',')} orderId={orderId} role={role} lotOptions={view.lotOptions} onChanged={() => voi
src/modules/qa/ui/QaComplianceTab.tsx:122:                {['Date', 'Format', 'Lot', 'Mark', 'Report no.', 'Result', 'File', 'By', ''].map((h) => (
src/modules/qa/ui/QaComplianceTab.tsx:137:                  <td className="px-4 py-2 text-xs">{r.lotTypeLabel}<br />{r.lotLabel}</td>
src/modules/qa/ui/QaComplianceTab.tsx:213:  initial: { form: QaFormKey; lotType?: QaLotType; lotId?: number };
src/modules/qa/ui/QaComplianceTab.tsx:219:  const [lotType, setLotType] = useState<QaLotType>(initial.lotType && form.lotTypes.includes(initial.lotType) ? initial.lotType : form.lotTypes[0]);
src/modules/qa/ui/QaComplianceTab.tsx:220:  const [lotId, setLotId] = useState<string>(initial.lotId ? String(initial.lotId) : '');
src/modules/qa/ui/QaComplianceTab.tsx:232:  const lots = view.lotOptions.filter((l) => l.lotType === lotType);
src/modules/qa/ui/QaComplianceTab.tsx:237:    if (!f.lotTypes.includes(lotType)) {
src/modules/qa/ui/QaComplianceTab.tsx:238:      setLotType(f.lotTypes[0]);
src/modules/qa/ui/QaComplianceTab.tsx:239:      setLotId('');
src/modules/qa/ui/QaComplianceTab.tsx:248:    const r = await addQaRecordAction(orderId, { form: formKey, lotType, lotId, stage, ...v, header, rows, fileKey: file?.key ?? '', fileName: file?.name ?? '
src/modules/qa/ui/QaComplianceTab.tsx:269:            <select className={fieldCls} value={lotType} onChange={(e) => { setLotType(e.target.value as QaLotType); setLotId(''); }}>
src/modules/qa/ui/QaComplianceTab.tsx:270:              {form.lotTypes.map((t) => (
src/modules/qa/ui/QaComplianceTab.tsx:275:          {lotType !== 'ORDER' && (
src/modules/qa/ui/QaComplianceTab.tsx:277:              <span className={labelCls}>Lot</span>
src/modules/qa/ui/QaComplianceTab.tsx:278:              <select className={fieldCls} value={lotId} onChange={(e) => setLotId(e.target.value)}>
src/modules/qa/ui/QaComplianceTab.tsx:280:                {lots.map((l) => (
src/modules/qa/ui/QaComplianceTab.tsx:284:              {!lots.length && <span className="text-xs text-rose-700">No {LOT_TYPE_LABEL[lotType].toLowerCase()} on this order yet.</span>}
src/modules/qa/ui/QaComplianceTab.tsx:306:            <span className={labelCls}>Mark no. (blank = whole lot)</span>
src/modules/qa/ui/QaPhase2Panels.tsx:11:/** Sampling counters: required vs done per check line and lot (shortfall = TO BE ARRANGED). */
src/modules/qa/ui/QaPhase2Panels.tsx:16:      <p className="text-sm font-bold text-slate-700">Sampling counters (per lot)</p>
src/modules/qa/ui/QaPhase2Panels.tsx:18:        Rule per check line on <a className="text-blue-700 hover:underline" href="/production/qa-checks">QA check lines</a>. Rows of the records on the lot coun
src/modules/qa/ui/QaPhase2Panels.tsx:21:        <p className="mt-2 text-xs text-slate-500">No lot with a sampling rule yet.</p>
src/modules/qa/ui/QaPhase2Panels.tsx:26:              <tr>{['Check', 'Lot', 'Required', 'Done', ''].map((h) => <th key={h} className="px-3 py-1">{h}</th>)}</tr>
src/modules/qa/ui/QaPhase2Panels.tsx:30:                <tr key={`${s.code}-${s.lotType}-${s.lotId}`} className="border-t border-slate-100">
src/modules/qa/ui/QaPhase2Panels.tsx:32:                  <td className="px-3 py-1">{s.lotLabel}</td>
src/modules/qa/ui/QaPhase2Panels.tsx:46:/** Hold point 4.1 per fab lot: releases (marks + pieces) and released vs sent per mark. */
src/modules/qa/ui/QaPhase2Panels.tsx:57:          <p className="text-sm font-bold text-slate-700">4.1 Release for galvanizing – per fab lot</p>
src/modules/qa/ui/QaPhase2Panels.tsx:66:            Record 4.1 release for a fab lot
src/modules/qa/ui/QaPhase2Panels.tsx:128:    <Modal title="4.1 release for a fab lot" onClose={onClose}>
src/modules/qa/ui/QaPhase2Panels.tsx:154:          <label className={labelCls} htmlFor="fr-lines">Marks and pieces of the fab lot (one per line: mark pieces)</label>
src/modules/qa/ui/QapParamsPanel.tsx:17:import { LOT_TYPE_LABEL, instrumentUsable, type QaLotType } from '@/lib/qa/forms';
src/modules/qa/ui/QapParamsPanel.tsx:36: * counter (done / required per lot), the entry form of the line at its scope (limits checked on
src/modules/qa/ui/QapParamsPanel.tsx:58:    const m = new Map<string, { done: number; required: number; failed: number; lots: number }>();
src/modules/qa/ui/QapParamsPanel.tsx:60:      const x = m.get(c.sl) ?? { done: 0, required: 0, failed: 0, lots: 0 };
src/modules/qa/ui/QapParamsPanel.tsx:64:      x.lots++;
src/modules/qa/ui/QapParamsPanel.tsx:110:          <p className="text-xs text-slate-500">{view.lines.length} lines · {view.lines.reduce((a, l) => a + l.params.length, 0)} parameters · record each ch
src/modules/qa/ui/QapParamsPanel.tsx:160:                        <td className="px-3 py-2 text-xs">{LOT_TYPE_LABEL[l.lotType as QaLotType] ?? l.lotType}</td>
src/modules/qa/ui/QapParamsPanel.tsx:164:                              {c.done} / {c.required} ({c.lots} lot{c.lots === 1 ? '' : 's'}){c.failed ? <span className="text-rose-700"> · {c.failed} fail</s
src/modules/qa/ui/QapParamsPanel.tsx:219:          lotOptions={view.lotOptions}
src/modules/qa/ui/QapParamsPanel.tsx:264:          <tr>{['Date', 'Lot / mark / ref', ...shown.map((p) => p.code), 'Result', 'File', 'By', ''].map((h) => <th key={h} className="px-2 py-1">{h}</th>)}</t
src/modules/qa/ui/QapParamsPanel.tsx:270:              <td className="px-2 py-1">{e.lotLabel}{e.markNo ? ` · ${e.markNo}` : ''}{e.subRef ? ` · ${e.subRef}` : ''}{e.sampleCount > 1 ? ` · ${e.sampleC
src/modules/qa/ui/QapParamsPanel.tsx:292:/** Entry form of one QAP line (QA tab and the point-of-work QAP checks; `initial` pre-fills the lot in hand). */
src/modules/qa/ui/QapParamsPanel.tsx:296:  lotOptions,
src/modules/qa/ui/QapParamsPanel.tsx:305:  initial?: { lotType: QaLotType; lotId: number | null } | null;
src/modules/qa/ui/QapParamsPanel.tsx:306:  lotOptions: OrderParamsView['lotOptions'];
src/modules/qa/ui/QapParamsPanel.tsx:313:  const start = initial && types.includes(initial.lotType) ? initial : null;
src/modules/qa/ui/QapParamsPanel.tsx:314:  const [lotType, setLotType] = useState<QaLotType>(start?.lotType ?? types[0]);
src/modules/qa/ui/QapParamsPanel.tsx:315:  const [lotId, setLotId] = useState(start?.lotId ? String(start.lotId) : '');
src/modules/qa/ui/QapParamsPanel.tsx:321:  const lots = lotOptions.filter((l) => l.lotType === lotType);
src/modules/qa/ui/QapParamsPanel.tsx:322:  const lot = lots.find((l) => String(l.id) === lotId);
src/modules/qa/ui/QapParamsPanel.tsx:329:    const r = await addQapInspectionAction(orderId, { lineId: line.id, lotType, lotId, ...v, values: vals, fileKey: file?.key ?? '', fileName: file?.name ?? ''
src/modules/qa/ui/QapParamsPanel.tsx:343:            <select className={fieldCls} value={lotType} onChange={(e) => { setLotType(e.target.value as QaLotType); setLotId(''); }}>
src/modules/qa/ui/QapParamsPanel.tsx:347:          {lotType !== 'ORDER' && (
src/modules/qa/ui/QapParamsPanel.tsx:349:              <span className={labelCls}>Lot</span>
src/modules/qa/ui/QapParamsPanel.tsx:350:              <select className={fieldCls} value={lotId} onChange={(e) => setLotId(e.target.value)}>
src/modules/qa/ui/QapParamsPanel.tsx:352:                {lots.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
src/modules/qa/ui/QapParamsPanel.tsx:354:              {!lots.length && <span className="text-xs text-rose-700">No {LOT_TYPE_LABEL[lotType].toLowerCase()} on this order yet – record against the whol
src/modules/qa/ui/QapParamsPanel.tsx:364:            <datalist id="qap-marks">{(lot?.marks ?? []).map((m) => <option key={m} value={m} />)}</datalist>
src/modules/qa/ui/QapParamsPanel.tsx:374:          {line.lotType === 'RM_LOT' && (
src/modules/qa/ui/QapParamsPanel.tsx:410:                {p.perScope !== 'piece' && p.perScope !== line.lotType.toLowerCase() ? <span className="font-normal text-slate-400"> · per {p.perScope}</span>
src/modules/qa/ui/QapStageChecks.tsx:10:import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
src/modules/qa/ui/QapStageChecks.tsx:23:export interface StageLot {
src/modules/qa/ui/QapStageChecks.tsx:24:  lotType: QaLotType;
src/modules/qa/ui/QapStageChecks.tsx:29: * QAP checks at the point of work (RM inward, production / fab lot, galvanising receive): only the
src/modules/qa/ui/QapStageChecks.tsx:30: * order's QAP lines of that stage, their status on the lot in hand (pending / OK / out of limit) and the
src/modules/qa/ui/QapStageChecks.tsx:31: * QA tab's entry form pre-filled with the lot. Same server actions as the QA tab (limits -> NCR F-10).
src/modules/qa/ui/QapStageChecks.tsx:34:export function QapStageChecks({ orderId, stage, role, lots = [], button = false, title }: { orderId: number; stage: QapWorkStage; role: string; lots?: StageLot
src/modules/qa/ui/QapStageChecks.tsx:44:            <Panel orderId={orderId} stage={stage} role={role} lots={lots} />
src/modules/qa/ui/QapStageChecks.tsx:52:      <Panel orderId={orderId} stage={stage} role={role} lots={lots} />
src/modules/qa/ui/QapStageChecks.tsx:57:function Panel({ orderId, stage, role, lots }: { orderId: number; stage: QapWorkStage; role: string; lots: StageLot[] }) {
src/modules/qa/ui/QapStageChecks.tsx:62:  const [lotKey, setLotKey] = useState(lots[0] ? `${lots[0].lotType}:${lots[0].id}` : '');
src/modules/qa/ui/QapStageChecks.tsx:77:  const lot = useMemo(() => {
src/modules/qa/ui/QapStageChecks.tsx:78:    if (!view || !lotKey) return null;
src/modules/qa/ui/QapStageChecks.tsx:79:    const [t, id] = lotKey.split(':');
src/modules/qa/ui/QapStageChecks.tsx:80:    const o = view.lotOptions.find((x) => x.lotType === t && x.id === Number(id));
src/modules/qa/ui/QapStageChecks.tsx:81:    return { lotType: t as QaLotType, id: Number(id), label: o?.label ?? `${LOT_TYPE_LABEL[t as QaLotType] ?? t} #${id}`, marks: o?.marks ?? [] };
src/modules/qa/ui/QapStageChecks.tsx:82:  }, [view, lotKey]);
src/modules/qa/ui/QapStageChecks.tsx:86:    return linesForStage(view.lines, stage).map((l) => ({ line: l, st: lineStatus(l, view.counters, view.events, lot) }));
src/modules/qa/ui/QapStageChecks.tsx:87:  }, [view, stage, lot]);
src/modules/qa/ui/QapStageChecks.tsx:102:        {lots.length > 1 && (
src/modules/qa/ui/QapStageChecks.tsx:103:          <select className={`${fieldCls} h-8 max-w-sm py-1`} value={lotKey} onChange={(e) => setLotKey(e.target.value)} aria-label="Lot">
src/modules/qa/ui/QapStageChecks.tsx:104:            {lots.map((l) => {
src/modules/qa/ui/QapStageChecks.tsx:105:              const o = view.lotOptions.find((x) => x.lotType === l.lotType && x.id === l.id);
src/modules/qa/ui/QapStageChecks.tsx:106:              return <option key={`${l.lotType}:${l.id}`} value={`${l.lotType}:${l.id}`}>{o?.label ?? `${LOT_TYPE_LABEL[l.lotType]} #${l.id}`}</option>;
src/modules/qa/ui/QapStageChecks.tsx:110:        {lots.length === 1 && lot && <span className="text-slate-600">Lot: <b>{lot.label}</b></span>}
src/modules/qa/ui/QapStageChecks.tsx:111:        {!lots.length && <span className="text-slate-600">Whole order (record against the lot or the order with the mark)</span>}
src/modules/qa/ui/QapStageChecks.tsx:129:                <td className="px-2 py-1.5 text-xs">{LOT_TYPE_LABEL[l.lotType as QaLotType] ?? l.lotType}</td>
src/modules/qa/ui/QapStageChecks.tsx:149:          lotOptions={view.lotOptions}
src/modules/qa/ui/QapStageChecks.tsx:152:          initial={lot && recording.lotType === lot.lotType ? { lotType: lot.lotType, lotId: lot.id } : null}
src/modules/qa/ui/ToBeArrangedList.tsx:6:import { LOT_TYPE_LABEL, type QaLotType } from '@/lib/qa/forms';
src/modules/qa/ui/ToBeArrangedList.tsx:10:  lotType: QaLotType;
src/modules/qa/ui/ToBeArrangedList.tsx:11:  lotId: number | null;
src/modules/qa/ui/ToBeArrangedList.tsx:12:  lotLabel: string;
src/modules/qa/ui/ToBeArrangedList.tsx:17: * Lot-wise list of open "TO BE ARRANGED" items (Puja 01-12-2026): shown on the order's compliance
src/modules/qa/ui/ToBeArrangedList.tsx:19: * offer is, for the lots holding the called marks.
src/modules/qa/ui/ToBeArrangedList.tsx:38:            <th className="px-4 py-1">Lot</th>
src/modules/qa/ui/ToBeArrangedList.tsx:48:                <td className="px-4 py-1.5 text-xs">{i === 0 ? <><b>{LOT_TYPE_LABEL[g.lotType]}</b><br />{g.lotLabel}</> : ''}</td>
src/modules/qa/ui/ToBeArrangedList.tsx:64:/** Small red-amber badge for a lot / card: "NABL TEST TO BE ARRANGED". */
src/modules/qap/server/guard.ts:33:  const recs = await tx.qaRecord.findMany({ where: { orderId, form: 'DISPATCH_CLEARANCE', voidedAt: null }, select: { lotType: true, lotId: true, fileKey: true } });
src/modules/qap/server/guard.ts:34:  if (!dccCovers(recs.map((r) => ({ lotType: r.lotType, lotId: r.lotId, hasFile: !!r.fileKey })), o.dispatchId ?? null)) {
src/modules/qap/server/guard.ts:42: * Galvanising OUT challan block: hold point 4.1 (release for galvanizing), per fab lot (QA phase 2):
src/modules/qap/server/guard.ts:44: * per fab lot (marks + pieces) must cover what was already sent OUT plus this challan.
src/modules/qap/server/params.ts:9:import { LOT_TYPE_LABEL, instrumentUsable, type QaLotType } from '@/lib/qa/forms';
src/modules/qap/server/params.ts:18:  type CounterLot,
src/modules/qap/server/params.ts:118:  lotType: l.lotType,
src/modules/qap/server/params.ts:253:// ------------------------------------------------------------------ lots of an order (passed in by the QA service)
src/modules/qap/server/params.ts:255:export interface ParamLots {
src/modules/qap/server/params.ts:256:  rmLots: { id: number; label: string; marks: string[]; pieces: number; heatNo: string | null }[];
src/modules/qap/server/params.ts:257:  fabLots: { id: number; label: string; marks: string[]; lines: { markNo: string; pieces: number }[] }[];
src/modules/qap/server/params.ts:258:  galvLots: { id: number; label: string; marks: string[]; lines: { markNo: string; pieces: number }[] }[];
src/modules/qap/server/params.ts:262:export function counterLots(lots: ParamLots): CounterLot[] {
src/modules/qap/server/params.ts:265:    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces })),
src/modules/qap/server/params.ts:266:    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines) })),
src/modules/qap/server/params.ts:267:    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as const, id: l.id, label: l.label, marks: l.marks, pieces: sum(l.lines) })),
src/modules/qap/server/params.ts:268:    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as const, id: l.id, label: l.label, marks: l.marks, pieces: l.pieces })),
src/modules/qap/server/params.ts:273:  const rows = await db.qapInspectionEvent.findMany({ where: { setId, voidedAt: null }, select: { sl: true, lotType: true, lotId: true, markNo: true, sampleCount: 
src/modules/qap/server/params.ts:274:  return rows.map((e): EventFact => ({ lineSl: e.sl, lotType: e.lotType, lotId: e.lotId, markNo: e.markNo, sampleCount: e.sampleCount, hasFile: !!e.fileKey, status
src/modules/qap/server/params.ts:278: * TO BE ARRANGED items of the order's parameter set: sampling shortfall per line and lot, and events
src/modules/qap/server/params.ts:281:export async function paramFlags(db: Db, orderId: number, lots: ParamLots): Promise<{ flags: QaFlag[]; counters: ReturnType<typeof lineCounters> }> {
src/modules/qap/server/params.ts:288:    db.qapInspectionEvent.findMany({ where: { setId: set.id, voidedAt: null, fileKey: null }, select: { id: true, sl: true, lotType: true, lotId: true, lotLabel: t
src/modules/qap/server/params.ts:290:  const cl = counterLots(lots);
src/modules/qap/server/params.ts:299:        lotType: c.lotType,
src/modules/qap/server/params.ts:300:        lotId: c.lotId,
src/modules/qap/server/params.ts:301:        lotLabel: c.lotLabel,
src/modules/qap/server/params.ts:306:        marks: cl.find((x) => x.lotType === c.lotType && x.id === c.lotId)?.marks ?? [],
src/modules/qap/server/params.ts:312:    const lot = cl.find((x) => x.lotType === e.lotType && x.id === e.lotId);
src/modules/qap/server/params.ts:314:      lotType: e.lotType as QaLotType,
src/modules/qap/server/params.ts:315:      lotId: e.lotId,
src/modules/qap/server/params.ts:316:      lotLabel: e.lotLabel ?? 'Whole order',
src/modules/qap/server/params.ts:321:      marks: e.markNo ? [e.markNo.toUpperCase()] : lot?.marks ?? [],
src/modules/qap/server/params.ts:330:export async function getOrderParams(orderId: number, lots: ParamLots) {
src/modules/qap/server/params.ts:333:  if (!set) return { set: null, masters, lines: [], counters: [], events: [], formats: formatsOf(null), lotOptions: [] as ReturnType<typeof lotOptionsOf> };
src/modules/qap/server/params.ts:337:    paramFlags(prisma, orderId, lots),
src/modules/qap/server/params.ts:346:    lotOptions: lotOptionsOf(lots),
src/modules/qap/server/params.ts:351:function lotOptionsOf(lots: ParamLots) {
src/modules/qap/server/params.ts:353:    ...lots.rmLots.map((l) => ({ lotType: 'RM_LOT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
src/modules/qap/server/params.ts:354:    ...lots.fabLots.map((l) => ({ lotType: 'FAB_LOT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
src/modules/qap/server/params.ts:355:    ...lots.galvLots.map((l) => ({ lotType: 'GALV_LOT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
src/modules/qap/server/params.ts:356:    ...lots.consignments.map((l) => ({ lotType: 'CONSIGNMENT' as QaLotType, id: l.id, label: l.label, marks: l.marks })),
src/modules/qap/server/params.ts:366:    lotType: e.lotType,
src/modules/qap/server/params.ts:367:    lotId: e.lotId,
src/modules/qap/server/params.ts:368:    lotLabel: e.lotLabel,
src/modules/qap/server/params.ts:408:  lots: ParamLots,
src/modules/qap/server/params.ts:409:  raiseNcr: (tx: Tx, ev: { orderId: number; lotType: string; lotId: number | null; lotLabel: string; markNo: string | null; sl: string; eventDate: Date }, codes: s
src/modules/qap/server/params.ts:421:  const lotType = String(input.lotType ?? line.lotType) as QaLotType;
src/modules/qap/server/params.ts:422:  if (!lotTypesFor(line).includes(lotType)) throw new UserError(`QAP ${line.sl} is recorded against: ${lotTypesFor(line).map((t) => LOT_TYPE_LABEL[t]).join(' / ')}
src/modules/qap/server/params.ts:423:  let lotId: number | null = null;
src/modules/qap/server/params.ts:424:  let lotLabel = 'Whole order';
src/modules/qap/server/params.ts:425:  if (lotType !== 'ORDER') {
src/modules/qap/server/params.ts:426:    const lot = lotOptionsOf(lots).find((l) => l.lotType === lotType && l.id === Number(input.lotId));
src/modules/qap/server/params.ts:427:    if (!lot) throw new UserError(`Pick the ${LOT_TYPE_LABEL[lotType].toLowerCase()} of this order.`);
src/modules/qap/server/params.ts:428:    lotId = lot.id;
src/modules/qap/server/params.ts:429:    lotLabel = lot.label;
src/modules/qap/server/params.ts:466:        lotType,
src/modules/qap/server/params.ts:467:        lotId,
src/modules/qap/server/params.ts:468:        lotLabel,
src/modules/qap/server/params.ts:490:    await audit(tx, user, 'qap_inspection_events', row.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, sl: line.sl, lotType, lotId, markNo, status, values: Objec
src/modules/qap/server/params.ts:493:      const n = await raiseNcr(tx, { orderId, lotType, lotId, lotLabel, markNo, sl: line.sl, eventDate }, ev.violations.map((v) => `${line.sl}.${v.code}`), violati
src/modules/qap/server/params.ts:538:export async function formatPrintData(q: { orderId: number | null; code: string; lotType?: string | null; lotId?: number | null; blank: boolean }) {
src/modules/qap/server/params.ts:550:            where: { setId: set.id, voidedAt: null, ...(q.lotType ? { lotType: q.lotType } : {}), ...(q.lotId ? { lotId: q.lotId } : {}) },
src/modules/qap/server/service.ts:353:      const recs = await tx.qaRecord.findMany({ where: { orderId: cp.qap.orderId, form: 'DISPATCH_CLEARANCE', voidedAt: null }, select: { lotType: true, lotId: tr
src/modules/qap/server/service.ts:354:      if (!dccCovers(recs.map((r) => ({ lotType: r.lotType, lotId: r.lotId, hasFile: !!r.fileKey })), null)) {
src/modules/register/server/query.ts:66:export interface RegisterLotView {
src/modules/register/server/query.ts:81:  lots: RegisterLotView[];
src/modules/register/server/query.ts:91:  const [lots, lines, hiddenDuplicates] = await Promise.all([
src/modules/register/server/query.ts:92:    prisma.registerPlanningLot.findMany({ where: { source: REGISTER_SOURCE, ...where }, orderBy: [{ planningDate: 'asc' }, { planningNo: 'asc' }] }),
src/modules/register/server/query.ts:95:      include: { lot: { select: { planningNo: true, planningDate: true, mcNo: true } } },
src/modules/register/server/query.ts:105:    lots: lots.map((l) => ({
src/modules/register/server/query.ts:116:      lineCount: lines.filter((x) => x.lotId === l.id).length,
src/modules/register/server/query.ts:122:      planningNo: l.lot.planningNo,
src/modules/register/server/query.ts:123:      planningDate: ymd(l.lot.planningDate),
src/modules/register/server/query.ts:124:      mcNo: l.lot.mcNo,
src/modules/register/server/query.ts:182:  const all = await prisma.registerPlanningLot.findMany({ where: { source: REGISTER_SOURCE }, select: { poNumber: true }, distinct: ['poNumber'] });
src/modules/register/server/query.ts:193:  lots: number;
src/modules/register/server/query.ts:205:    { po_number: string; order_id: number | null; client: string | null; project: string | null; state: string | null; lots: bigint; lines: bigint; req_kg: num
src/modules/register/server/query.ts:208:      count(DISTINCT l.lot_id) AS lots, count(*) AS lines, sum(l.req_kg)::float AS req_kg,
src/modules/register/server/query.ts:213:    FROM register_lines l JOIN register_planning_lots p ON p.id = l.lot_id
src/modules/register/server/query.ts:223:    lots: Number(r.lots),
src/modules/register/ui/RegisterView.tsx:55:  const { lines, lots } = data;
src/modules/register/ui/RegisterView.tsx:85:            <span className="rounded-lg border border-slate-200 px-3 py-2"><b>{lots.length}</b> planning lots</span>
src/modules/register/ui/RegisterView.tsx:98:            <h2 className="mb-1 text-sm font-bold text-slate-700">Planning lots and MC</h2>
src/modules/register/ui/RegisterView.tsx:109:                  {lots.map((l) => (
src/modules/register/ui/RegisterView.tsx:128:            <h2 className="mb-1 text-sm font-bold text-slate-700">BOM against planning (one row per mark per lot)</h2>
src/modules/registers/server/dispatchDocs.ts:4:// – the user checks them before saving. Section lines are traced back to the incoming supplier invoices (receipt lots)
src/modules/registers/server/dispatchDocs.ts:12:import { ACCEPTED_DECISIONS, lotKg } from '@/lib/costing/poProgress';
src/modules/registers/server/dispatchDocs.ts:286: * lots of the same order + section, FIFO) with their actual invoice rate. Default window: the last 2 years.
src/modules/registers/server/dispatchDocs.ts:313:  const [lots, sm, zincRow] = await Promise.all([
src/modules/registers/server/dispatchDocs.ts:314:    prisma.rmReceiptLot.findMany({ where: { receipt: { orderId, receiptDate: { gte: new Date(`${since}T00:00:00Z`) } } }, select: { id: true, sectionKe
src/modules/registers/server/dispatchDocs.ts:321:  const lotRows = lots
src/modules/registers/server/dispatchDocs.ts:323:    .map((l) => ({ lotId: l.id, receiptNo: l.receipt.receiptNo, receiptDate: l.receipt.receiptDate.toISOString().slice(0, 10), supplier: l.receipt.supp
src/modules/registers/server/dispatchDocs.ts:351:  const allLots = await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId } }, select: { sectionKey: true, decision: true, wtKg: true, measure
src/modules/registers/server/dispatchDocs.ts:352:  for (const l of allLots) if ((ACCEPTED_DECISIONS as readonly string[]).includes(l.decision)) row(l.sectionKey).receivedKg += lotKg({ wtKg: l.wtKg ? l
src/modules/registers/server/galvLots.ts:16:} from '@/lib/registers/galvLots';
src/modules/registers/server/galvLots.ts:21:// Galvanising lots (OUT challan = lot, IN challans linked with black / galv kg) and zinc issued by us,
src/modules/registers/server/galvLots.ts:22:// per galvaniser (Puja / Satya 01-12-2026). Logic in src/lib/registers/galvLots.ts.
src/modules/registers/server/galvLots.ts:34:export interface LotView {
src/modules/registers/server/galvLots.ts:43:  /** LOT (typed on the lot) | MASTER (Costing Master GALV_ZINC_PCT) | null */
src/modules/registers/server/galvLots.ts:61:  lots: number;
src/modules/registers/server/galvLots.ts:71:  lotLabel: string | null;
src/modules/registers/server/galvLots.ts:72:  lotRef: string | null;
src/modules/registers/server/galvLots.ts:78:  lots: LotView[];
src/modules/registers/server/galvLots.ts:107:  const lots: LotView[] = challans
src/modules/registers/server/galvLots.ts:132:      } satisfies LotView;
src/modules/registers/server/galvLots.ts:151:        lots: my.length,
src/modules/registers/server/galvLots.ts:155:  const lotLabel = new Map(lots.map((l) => [l.id, `${l.challanNo} (${l.date}, PO ${l.poNumber})`]));
src/modules/registers/server/galvLots.ts:157:    lots.map((l) => ({ partyId: l.partyId, party: l.party, figures: l.figures })),
src/modules/registers/server/galvLots.ts:162:    lots: lots.reverse(),
src/modules/registers/server/galvLots.ts:173:      lotLabel: z.outChallanId ? lotLabel.get(z.outChallanId) ?? null : null,
src/modules/registers/server/galvLots.ts:174:      lotRef: z.lotRef,
src/modules/registers/server/galvLots.ts:183:/** Proposal for an IN challan: its galvanised kg spread over the galvaniser's open lots, oldest first. */
src/modules/registers/server/galvLots.ts:191:  const open = ov.lots
src/modules/registers/server/galvLots.ts:207:/** Link an IN challan (trip) to a lot (OUT challan) with the black kg returned and galvanised kg received. */
src/modules/registers/server/galvLots.ts:212:  if (!Number.isInteger(outId) || !Number.isInteger(inId)) throw new UserError('Choose the lot (OUT challan) and the IN challan.');
src/modules/registers/server/galvLots.ts:217:    // one save at a time per lot (the over-return check and the insert must not interleave)
src/modules/registers/server/galvLots.ts:220:    if (await tx.galvLotLink.findUnique({ where: { outChallanId_inChallanId: { outChallanId: outId, inChallanId: inId } } })) throw new UserError('This IN 
src/modules/registers/server/galvLots.ts:232:    await logEdit(tx, user, 'galv_lot_links', row.id, 'CREATED', null, { lot: out.challanNo, in: inn.challanNo, blackKg, galvKg });
src/modules/registers/server/galvLots.ts:247:/** Contract zinc % typed on a lot (blank = Costing Master GALV_ZINC_PCT of the galvaniser). */
src/modules/registers/server/galvLots.ts:252:    if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
src/modules/registers/server/galvLots.ts:259:/** Zinc issued by us to a galvaniser (kg; rate Rs/kg optional; against a lot or a reference). */
src/modules/registers/server/galvLots.ts:273:      if (!c || c.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
src/modules/registers/server/galvLots.ts:274:      if (c.vendorId !== null && c.vendorId !== vendor.id) throw new UserError('The lot belongs to another galvaniser.');
src/modules/registers/server/galvLots.ts:275:      // One zinc issue per lot (05-12-2026: no duplicate entry); a return (negative kg) is a separate entry.
src/modules/registers/server/galvLots.ts:278:        if (had) throw new UserError(`Zinc for this lot is already issued (#${had.id}). Not entered again – correct that entry instead.`);
src/modules/registers/server/galvLots.ts:282:      data: { issueDate, partyId: vendor.id, kg, rate, outChallanId, lotRef: str(i.lotRef, 100), docNo: str(i.docNo, 100), remarks: str(i.remarks, 300), cr
src/modules/registers/server/mutations.ts:88:  // QAP hold point 4.1: nothing goes to the galvaniser before the release for galvanizing (per fab lot).
src/modules/registers/server/mutations.ts:105:  // the lot takes the contract zinc % when the contract has one.
src/modules/registers/server/parse.ts:7:// Small input parsers shared by the galvanising lot / zinc, customer, contractor quality and machine
src/modules/registers/ui/GalvLotsPage.tsx:10:import { LOT_STATUS_LABEL, type LotStatus } from '@/lib/registers/galvLots';
src/modules/registers/ui/GalvLotsPage.tsx:20:} from '@/app/actions/galvLots';
src/modules/registers/ui/GalvLotsPage.tsx:21:import type { GalvOverview } from '../server/galvLots';
src/modules/registers/ui/GalvLotsPage.tsx:27:const STATUS_TONE: Record<LotStatus, 'amber' | 'blue' | 'green' | 'red'> = { AT_GALVANISER: 'amber', PART_RETURNED: 'blue', RETURNED: 'green', OVER_RETURNE
src/modules/registers/ui/GalvLotsPage.tsx:32:/** Galvanising out / in (UI template FAC-01): lots (OUT challan = lot, IN trips linked), black due / zinc due per galvaniser, zinc issued. */
src/modules/registers/ui/GalvLotsPage.tsx:33:export function GalvLotsPage({ role, lotNos = {} }: { role: string; /** challan id -> G-nn lot no. (tmpl_settings series) */ lotNos?: Record<number, string
src/modules/registers/ui/GalvLotsPage.tsx:38:  const [openLot, setOpenLot] = useState<number | null>(null);
src/modules/registers/ui/GalvLotsPage.tsx:59:  const lotOpen = data.lots.find((l) => l.id === openLot) ?? null;
src/modules/registers/ui/GalvLotsPage.tsx:66:        sub="Out: lot from items cleared at hold point 4.1 (one OUT challan = one lot; material + zinc on the same challan). In: receipt against the lot (I
src/modules/registers/ui/GalvLotsPage.tsx:77:        Zinc required = black sent × contract zinc % (typed on the lot, else Costing Master GALV_ZINC_PCT of the galvaniser). Flags: piece short and weigh
src/modules/registers/ui/GalvLotsPage.tsx:86:          head={['Galvaniser', 'Lots (open)', 'Black sent kg', 'Black returned kg', 'Black due kg', 'Galv received kg', 'Actual zinc %', 'Contract zinc %',
src/modules/registers/ui/GalvLotsPage.tsx:91:            `${b.lots} (${b.openLots})`,
src/modules/registers/ui/GalvLotsPage.tsx:98:            <span key="r">{kg(b.zincRequiredKg)}{b.lotsWithoutPct > 0 && <span className="block text-[10px] text-amber-700">{b.lotsWithoutPct} lot(s) witho
src/modules/registers/ui/GalvLotsPage.tsx:107:      <Card title="Lots (OUT challans)">
src/modules/registers/ui/GalvLotsPage.tsx:109:          exportName="galvanising-lots"
src/modules/registers/ui/GalvLotsPage.tsx:110:          searchPlaceholder="Search lot, order, galvaniser"
src/modules/registers/ui/GalvLotsPage.tsx:112:          rootLabel="All lots"
src/modules/registers/ui/GalvLotsPage.tsx:115:            { key: 'OPEN', label: 'Open lots', tone: 'due' },
src/modules/registers/ui/GalvLotsPage.tsx:123:            { key: 'lot', label: 'Lot G-nn (OUT challan)' },
src/modules/registers/ui/GalvLotsPage.tsx:125:            { key: 'order', label: 'Orders in lot', filter: true },
src/modules/registers/ui/GalvLotsPage.tsx:136:          rows={data.lots.map((l) => {
src/modules/registers/ui/GalvLotsPage.tsx:144:                lot: `${lotNos[l.id] ? `${lotNos[l.id]} ` : ''}${l.challanNo}`,
src/modules/registers/ui/GalvLotsPage.tsx:158:                lot: (
src/modules/registers/ui/GalvLotsPage.tsx:160:                    {lotNos[l.id] && <b className="mr-1 text-blue-900">{lotNos[l.id]}</b>}
src/modules/registers/ui/GalvLotsPage.tsx:161:                    <span className={lotNos[l.id] ? 'text-xs text-slate-600' : 'font-bold'}>{l.challanNo}</span>
src/modules/registers/ui/GalvLotsPage.tsx:169:                contract: <ZincPctCell lot={l} canEdit={canEdit} onSave={(v) => run(setLotZincPctAction(l.id, v))} />,
src/modules/registers/ui/GalvLotsPage.tsx:173:                <button type="button" className="text-xs font-semibold text-blue-700 underline" onClick={() => setOpenLot(openLot === l.id ? null : l.id)}
src/modules/registers/ui/GalvLotsPage.tsx:174:                  {openLot === l.id ? 'Hide trips' : `Trips (${l.links.length})`}
src/modules/registers/ui/GalvLotsPage.tsx:183:              <b>Receipts (IN challans) against lot {lotOpen.challanNo}</b>
src/modules/registers/ui/GalvLotsPage.tsx:184:              <button type="button" className="text-slate-600 underline" onClick={() => setOpenLot(null)}>Close</button>
src/modules/registers/ui/GalvLotsPage.tsx:224:function ZincPctCell({ lot, canEdit, onSave }: { lot: GalvOverview['lots'][number]; canEdit: boolean; onSave: (v: string) => Promise<boolean> }) {
src/modules/registers/ui/GalvLotsPage.tsx:225:  const [v, setV] = useState(lot.lotZincPct === null ? '' : String(lot.lotZincPct));
src/modules/registers/ui/GalvLotsPage.tsx:226:  const shown = lot.figures.contractZincPct;
src/modules/registers/ui/GalvLotsPage.tsx:229:      <span title={lot.pctNote ?? undefined}>
src/modules/registers/ui/GalvLotsPage.tsx:231:        {lot.pctSource === 'MASTER' && <span className="ml-1 text-[10px] text-slate-400">master</span>}
src/modules/registers/ui/GalvLotsPage.tsx:235:    <span className="inline-flex items-center gap-1" title={lot.pctNote ?? (lot.pctSource === 'MASTER' ? 'From Costing Master – type to override for thi
src/modules/registers/ui/GalvLotsPage.tsx:237:        aria-label={`Contract zinc % of lot ${lot.challanNo}`}
src/modules/registers/ui/GalvLotsPage.tsx:242:        onBlur={() => { if (v !== (lot.lotZincPct === null ? '' : String(lot.lotZincPct))) void onSave(v); }}
src/modules/registers/ui/GalvLotsPage.tsx:244:      {lot.pctSource === 'MASTER' && !v && <span className="text-[10px] text-slate-400">master</span>}
src/modules/registers/ui/GalvLotsPage.tsx:245:      {lot.pctNote && !v && <span className="text-[10px] text-amber-700">!</span>}
src/modules/registers/ui/GalvLotsPage.tsx:252:/** Link an IN challan (trip) to one or more lots. "Propose" spreads its galv kg over the open lots, oldest first. */
src/modules/registers/ui/GalvLotsPage.tsx:259:  const pending = data.ins.filter((i) => i.galvWtKg === null || i.linkedGalvKg < i.galvWtKg - 0.001 || i.lots === 0);
src/modules/registers/ui/GalvLotsPage.tsx:260:  const lotsFor = data.lots.filter((l) => !inn || ((inn.partyId !== null && l.partyId !== null ? l.partyId === inn.partyId : l.party === inn.party) && l.f
src/modules/registers/ui/GalvLotsPage.tsx:265:    if (!r.data.length) return onError('No open lot of this galvaniser to propose (or the trip is fully linked).');
src/modules/registers/ui/GalvLotsPage.tsx:275:        return onError(`Lot ${data.lots.find((l) => String(l.id) === r.outId)?.challanNo ?? r.outId}: ${res.error}`);
src/modules/registers/ui/GalvLotsPage.tsx:285:    <Card title="Link a trip (IN challan) to its lot(s)">
src/modules/registers/ui/GalvLotsPage.tsx:304:              <select aria-label="Lot" className={fieldCls} value={r.outId} onChange={(e) => setRows(rows.map((x, j) => (j === idx ? { ...x, outId: e.targ
src/modules/registers/ui/GalvLotsPage.tsx:305:                <option value="">Lot…</option>
src/modules/registers/ui/GalvLotsPage.tsx:319:            <Button type="button" variant="outline" onClick={() => setRows([...rows, { outId: '', blackKg: '', galvKg: '', pieces: '' }])}>Add lot</Button
src/modules/registers/ui/GalvLotsPage.tsx:330:  const blank = { issueDate: today(), partyId: '', kg: '', rate: '', outChallanId: '', lotRef: '', docNo: '', remarks: '' };
src/modules/registers/ui/GalvLotsPage.tsx:332:  const lots = data.lots.filter((l) => !f.partyId || String(l.partyId) === f.partyId);
src/modules/registers/ui/GalvLotsPage.tsx:350:          <select aria-label="Against lot" className={fieldCls} value={f.outChallanId} onChange={(e) => setF({ ...f, outChallanId: e.target.value })}>
src/modules/registers/ui/GalvLotsPage.tsx:351:            <option value="">Against lot (optional)</option>
src/modules/registers/ui/GalvLotsPage.tsx:352:            {lots.map((l) => <option key={l.id} value={l.id}>{l.challanNo} · {l.date} · PO {l.poNumber}</option>)}
src/modules/registers/ui/GalvLotsPage.tsx:354:          <input aria-label="Lot reference" className={fieldCls} placeholder="Lot / challan ref" value={f.lotRef} onChange={(e) => setF({ ...f, lotRef: e.
src/modules/registers/ui/GalvLotsPage.tsx:360:        head={['Date', 'Galvaniser', 'Kg', ...(money ? ['Rate Rs/kg'] : []), 'Against lot', 'Ref', 'Doc no.', 'By', '']}
src/modules/registers/ui/GalvLotsPage.tsx:368:          z.lotLabel ?? '',
src/modules/registers/ui/GalvLotsPage.tsx:369:          z.lotRef ?? '',
src/modules/rm/columns.ts:7:/** Lot decision per size lot (Puja 28-11): set by the auto-mapping, Admin can override. DEBIT_NOTE = older entries. */
src/modules/rm/columns.ts:8:// VENDOR_HOLD (Puja 06-12-2026): over-length / short lot waiting for the vendor's reply – kept by the re-mapping like an override.
src/modules/rm/columns.ts:10:export type LotDecision = (typeof LOT_DECISIONS)[number];
src/modules/rm/columns.ts:13:export const DECISION_LABELS: Record<LotDecision, string> = {
src/modules/rm/columns.ts:17:  REJECTED: 'Reject (whole lot)',
src/modules/rm/columns.ts:23:/** Share of a received lot per order (rm_lot_allocations; null order = Free stock). */
src/modules/rm/columns.ts:41:  debitNotes: { lotId: number; sectionLabel: string; orderedLengthMm: number; measuredLengthMm: number; nos: number; kg: number; amount: number | null }[];
src/modules/rm/columns.ts:42:  /** This order's pieces still uncut after all accepted lots. */
src/modules/rm/columns.ts:110:export interface ReceiptLotView {
src/modules/rm/columns.ts:117:  /** Lot kg = standard kg (measured length × nos × section master kg/m). */
src/modules/rm/columns.ts:125:  decision: LotDecision;
src/modules/rm/columns.ts:126:  autoDecision: LotDecision | null;
src/modules/rm/columns.ts:130:  mapping: import('@/lib/planning/lotMapping').LotMapping | null;
src/modules/rm/columns.ts:137:  /** "Allocated to": orders sharing the lot's bars (Puja 06-12-2026). */
src/modules/rm/columns.ts:154:  lots: ReceiptLotView[];
src/modules/rm/columns.ts:165:  /** Receipts/lots changed after this plan was made: re-plan again. */
src/modules/rm/columns.ts:182:  /** PO (indent) lines ordered to a supplier: the lot is received against one of them. */
src/modules/rm/columns.ts:225:export interface LotRow {
src/modules/rm/columns.ts:252:  shortLots: number;
src/modules/rm/columns.ts:256:export const LOT_COLUMNS: DataColumn<LotRow>[] = [
src/modules/rm/server/indents.ts:314:    prisma.rmReceipt.findMany({ where: { orderId }, select: { indentId: true, supplier: true, lots: { select: { id: true, sectionKey: true, orderedLengthMm: true, 
src/modules/rm/server/indents.ts:334:    const lots = receipts.filter((x) => x.indentId === r.id || (x.indentId === null && current?.id === r.id)).flatMap((x) => x.lots.map((l) => ({ ...l, supplier: x
src/modules/rm/server/indents.ts:341:      lots.map((l) => ({ id: l.id, sectionKey: l.sectionKey, orderedLengthMm: l.orderedLengthMm, nos: l.nos, wtKg: num(l.wtKg), supplier: l.supplier, decision: l.d
src/modules/rm/server/lotAllocationRead.ts:5:/** One share of a received lot: order (null = Free stock), bars, kg, basis INDENT / PRIORITY / MANUAL / FREE. */
src/modules/rm/server/lotAllocationRead.ts:7:  lotId: number;
src/modules/rm/server/lotAllocationRead.ts:15:type Row = { lot_id: number; order_id: number | null; indent_line_id: number | null; bars: number; kg: string; basis: string };
src/modules/rm/server/lotAllocationRead.ts:18: * Active allocations of the given lots (Puja 06-12-2026). Before the migration, or for a lot with no allocation rows,
src/modules/rm/server/lotAllocationRead.ts:19: * the whole lot is its receipt's order (basis INDENT) – the old behaviour.
src/modules/rm/server/lotAllocationRead.ts:21:export async function lotShares(lotIds: number[]): Promise<Map<number, LotShare[]>> {
src/modules/rm/server/lotAllocationRead.ts:23:  if (!lotIds.length) return out;
src/modules/rm/server/lotAllocationRead.ts:26:      Prisma.sql`SELECT lot_id, order_id, indent_line_id, bars, kg::text AS kg, basis FROM rm_lot_allocations WHERE active AND lot_id IN (${Prisma.join(lo
src/modules/rm/server/lotAllocationRead.ts:30:    const a = out.get(r.lot_id) ?? [];
src/modules/rm/server/lotAllocationRead.ts:31:    a.push({ lotId: r.lot_id, orderId: r.order_id, indentLineId: r.indent_line_id, bars: Number(r.bars), kg: Number(r.kg), basis: r.basis });
src/modules/rm/server/lotAllocationRead.ts:32:    out.set(r.lot_id, a);
src/modules/rm/server/lotAllocationRead.ts:34:  const missing = lotIds.filter((id) => !out.has(id));
src/modules/rm/server/lotAllocationRead.ts:36:    const lots = await prisma.rmReceiptLot.findMany({ where: { id: { in: missing } }, select: { id: true, nos: true, wtKg: true, indentLineId: true, recei
src/modules/rm/server/lotAllocationRead.ts:37:    for (const l of lots) out.set(l.id, [{ lotId: l.id, orderId: l.receipt.orderId, indentLineId: l.indentLineId ?? null, bars: Number(l.nos ?? 0), kg: Nu
src/modules/rm/server/lotAllocations.ts:7:import { allocateLots as allocatePure, checkManualShares, sameShares, type AllocDemand, type AllocLot, type AllocShare } from '@/lib/rm/lotAllocate';
src/modules/rm/server/lotAllocations.ts:8:import { lotShares } from './lotAllocationRead';
src/modules/rm/server/lotAllocations.ts:10:// Received lot -> orders (Puja 06-12-2026, Aanchal 4-5 Dec): every lot's bars are split over the orders that need them
src/modules/rm/server/lotAllocations.ts:12:// AUTO rows (INDENT / PRIORITY / FREE) are rebuilt by allocateLots; MANUAL rows (reallocateLot) are never touched by it.
src/modules/rm/server/lotAllocations.ts:43:async function loadLots(lotIds: number[]): Promise<LotDb[]> {
src/modules/rm/server/lotAllocations.ts:44:  if (!lotIds.length) return [];
src/modules/rm/server/lotAllocations.ts:49:    FROM rm_receipt_lots l
src/modules/rm/server/lotAllocations.ts:54:    WHERE l.id IN (${Prisma.join(lotIds)})`);
src/modules/rm/server/lotAllocations.ts:62: * (kg in receipt jobs, kg allocated) from lots outside `lotIds`. Jobs for "new RM" are not material and do not count.
src/modules/rm/server/lotAllocations.ts:64:async function openDemand(keys: string[], lotIds: number[]): Promise<{ demand: AllocDemand[]; correct: Set<number> }> {
src/modules/rm/server/lotAllocations.ts:77:  const notLots = lotIds.length ? lotIds : [0];
src/modules/rm/server/lotAllocations.ts:83:        AND NOT (j.source_type = 'RECEIPT' AND j.source_id IN (${Prisma.join(notLots)}))
src/modules/rm/server/lotAllocations.ts:88:        FROM rm_lot_allocations a JOIN rm_receipt_lots l ON l.id = a.lot_id
src/modules/rm/server/lotAllocations.ts:89:        WHERE a.active AND a.order_id IN (${Prisma.join(orderIds)}) AND l.section_key IN (${Prisma.join(keys)}) AND a.lot_id NOT IN (${Prisma.join(notLots)})
src/modules/rm/server/lotAllocations.ts:117:  lots: number;
src/modules/rm/server/lotAllocations.ts:122:  rows: { lotId: number; shares: AllocShare[] }[];
src/modules/rm/server/lotAllocations.ts:127: * Allocate the lots' bars to orders (AUTO rows). A lot with active MANUAL rows is left as it is; a REJECTED lot loses its
src/modules/rm/server/lotAllocations.ts:128: * AUTO rows. `opts.dry` computes only. Every change is in edit_logs (rm_receipt_lots / allocation).
src/modules/rm/server/lotAllocations.ts:130:export async function allocateLots(lotIdsIn: number[], user: AllocUser, opts: { dry?: boolean } = {}): Promise<AllocRun> {
src/modules/rm/server/lotAllocations.ts:131:  const lotIds = [...new Set(lotIdsIn.filter((x) => Number.isInteger(x) && x > 0))];
src/modules/rm/server/lotAllocations.ts:132:  const empty: AllocRun = { lots: 0, changed: 0, manualKept: 0, orders: [], rows: [], skipped: null };
src/modules/rm/server/lotAllocations.ts:133:  if (!lotIds.length) return empty;
src/modules/rm/server/lotAllocations.ts:135:  const all = await loadLots(lotIds);
src/modules/rm/server/lotAllocations.ts:137:    (await prisma.$queryRaw<{ lot_id: number }[]>(sql`SELECT DISTINCT lot_id FROM rm_lot_allocations WHERE active AND basis = 'MANUAL' AND lot_id IN (${Pris
src/modules/rm/server/lotAllocations.ts:139:  const lots = all.filter((l) => !manual.has(l.id));
src/modules/rm/server/lotAllocations.ts:140:  // A deleted lot (Puja 07-12-2026, entry delete approved) loses its AUTO rows like a rejected one.
src/modules/rm/server/lotAllocations.ts:141:  const live = lots.filter((l) => l.decision !== 'REJECTED' && l.decision !== 'DELETED');
src/modules/rm/server/lotAllocations.ts:142:  const rejected = lots.filter((l) => l.decision === 'REJECTED' || l.decision === 'DELETED');
src/modules/rm/server/lotAllocations.ts:144:  // (a) open bars per indent line: ordered − bars of other lots of the line already with the line's order.
src/modules/rm/server/lotAllocations.ts:149:      SELECT id, indent_line_id FROM rm_receipt_lots WHERE indent_line_id IN (${Prisma.join(lineIds)}) AND decision NOT IN ('REJECTED', 'DELETED') AND id NO
src/modules/rm/server/lotAllocations.ts:150:    const shares = await lotShares(others.map((o) => o.id));
src/modules/rm/server/lotAllocations.ts:159:  const { demand } = await openDemand([...new Set(live.map((l) => l.section_key))], lotIds);
src/modules/rm/server/lotAllocations.ts:161:  const input: AllocLot[] = live.map((l) => ({
src/modules/rm/server/lotAllocations.ts:162:    lotId: l.id,
src/modules/rm/server/lotAllocations.ts:172:  const byLot = new Map<number, AllocShare[]>();
src/modules/rm/server/lotAllocations.ts:173:  for (const s of shares) byLot.set(s.lotId, [...(byLot.get(s.lotId) ?? []), s]);
src/modules/rm/server/lotAllocations.ts:175:  const current = await prisma.$queryRaw<{ lot_id: number; order_id: number | null; bars: number; basis: string }[]>(sql`
src/modules/rm/server/lotAllocations.ts:176:    SELECT lot_id, order_id, bars, basis FROM rm_lot_allocations WHERE active AND basis <> 'MANUAL' AND lot_id IN (${Prisma.join(lotIds)})`);
src/modules/rm/server/lotAllocations.ts:178:  for (const c of current) curBy.set(c.lot_id, [...(curBy.get(c.lot_id) ?? []), c]);
src/modules/rm/server/lotAllocations.ts:182:  const writes: { lotId: number; was: typeof current; next: AllocShare[] }[] = [];
src/modules/rm/server/lotAllocations.ts:184:    const next = byLot.get(l.id) ?? [];
src/modules/rm/server/lotAllocations.ts:186:    rows.push({ lotId: l.id, shares: next });
src/modules/rm/server/lotAllocations.ts:188:    // No rows yet and the whole lot stays on its receipt's order by indent = the reader's fallback already; still written.
src/modules/rm/server/lotAllocations.ts:189:    writes.push({ lotId: l.id, was, next });
src/modules/rm/server/lotAllocations.ts:191:  for (const l of rejected) if (curBy.get(l.id)?.length) writes.push({ lotId: l.id, was: curBy.get(l.id)!, next: [] });
src/modules/rm/server/lotAllocations.ts:197:        await tx.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE lot_id = ${w.lotId} AND active AND basis <> 'MANUAL'`);
src/modules/rm/server/lotAllocations.ts:199:          await tx.$executeRaw(sql`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, created_by_name)
src/modules/rm/server/lotAllocations.ts:200:            VALUES (${w.lotId}, ${s.orderId}, ${s.indentLineId}, ${s.bars}, ${r3(s.kg)}, ${s.basis}, ${user.name})`);
src/modules/rm/server/lotAllocations.ts:204:            tableName: 'rm_receipt_lots',
src/modules/rm/server/lotAllocations.ts:205:            recordId: w.lotId,
src/modules/rm/server/lotAllocations.ts:208:            newValue: w.next.length ? w.next.map((x) => `${x.orderId ?? 'FREE'}:${x.bars} ${x.basis}`).join(', ') : 'none (lot rejected)',
src/modules/rm/server/lotAllocations.ts:216:  return { lots: lotIds.length, changed: writes.length, manualKept: manual.size, orders: [...orders], rows, skipped: null };
src/modules/rm/server/lotAllocations.ts:219:/** Lots received on the order's receipts (not rejected ones too: their AUTO rows are cleared). */
src/modules/rm/server/lotAllocations.ts:220:export async function orderLotIds(orderId: number): Promise<number[]> {
src/modules/rm/server/lotAllocations.ts:221:  return (await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId } }, select: { id: true } })).map((l) => l.id);
src/modules/rm/server/lotAllocations.ts:239:export async function allocateAndReserve(lotIds: number[], user: AuthUser, skipReserve: number[] = []): Promise<string | null> {
src/modules/rm/server/lotAllocations.ts:241:    const run = await allocateLots(lotIds, user);
src/modules/rm/server/lotAllocations.ts:244:    return notes.length ? `Lot allocation saved; reservation not updated for ${notes.join('; ')}` : null;
src/modules/rm/server/lotAllocations.ts:246:    console.error('[rm] lot allocation', e);
src/modules/rm/server/lotAllocations.ts:247:    return `Lot allocation not updated: ${(e as Error).message}`;
src/modules/rm/server/lotAllocations.ts:252: * Manual re-allocation of one lot (Admin / Production): bars per order + Free, total = the lot's bars, reason required.
src/modules/rm/server/lotAllocations.ts:253: * Replaces every active row of the lot by MANUAL rows (auto allocation leaves them alone from then on).
src/modules/rm/server/lotAllocations.ts:255:export async function reallocateLot(lotId: number, sharesIn: { orderId: number | null; bars: number }[], reasonIn: unknown, user: AuthUser) {
src/modules/rm/server/lotAllocations.ts:256:  if (!hasAnyRole(user.role, ['Admin', 'Production'])) throw new UserError('Only Admin or Factory can re-allocate a lot.');
src/modules/rm/server/lotAllocations.ts:259:  if (!(await lotAllocTable())) throw new UserError('Lot allocation is not set up yet (migration 20261211230000_rm_lot_allocations).');
src/modules/rm/server/lotAllocations.ts:260:  const [lot] = await loadLots([lotId]);
src/modules/rm/server/lotAllocations.ts:261:  if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/lotAllocations.ts:262:  if (lot.decision === 'REJECTED') throw new UserError('A rejected lot is not stock – it cannot be allocated.');
src/modules/rm/server/lotAllocations.ts:264:  const err = checkManualShares(lot.nos, shares.length ? shares : [{ orderId: null, bars: 0 }]);
src/modules/rm/server/lotAllocations.ts:270:  const kgb = kgPerBarOf(lot);
src/modules/rm/server/lotAllocations.ts:271:  const before = await lotShares([lotId]);
src/modules/rm/server/lotAllocations.ts:272:  const was = before.get(lotId) ?? [];
src/modules/rm/server/lotAllocations.ts:274:    await tx.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE lot_id = ${lotId} AND active`);
src/modules/rm/server/lotAllocations.ts:276:      const line = s.orderId !== null && s.orderId === lot.indent_order_id ? lot.indent_line_id : null;
src/modules/rm/server/lotAllocations.ts:277:      await tx.$executeRaw(sql`INSERT INTO rm_lot_allocations (lot_id, order_id, indent_line_id, bars, kg, basis, reason, created_by_name)
src/modules/rm/server/lotAllocations.ts:278:        VALUES (${lotId}, ${s.orderId}, ${line}, ${s.bars}, ${r3(s.bars * kgb)}, 'MANUAL', ${reason}, ${user.name})`);
src/modules/rm/server/lotAllocations.ts:282:        tableName: 'rm_receipt_lots',
src/modules/rm/server/lotAllocations.ts:283:        recordId: lotId,
src/modules/rm/server/lotAllocations.ts:294:  return { lotId, note: notes.length ? `Re-allocated; reservation not updated for ${notes.join('; ')}` : null };
src/modules/rm/server/lotAllocations.ts:297:/** Back to the automatic allocation (Admin / Production, reason logged): MANUAL rows off, allocateLots again. */
src/modules/rm/server/lotAllocations.ts:298:export async function resetLotAllocation(lotId: number, reasonIn: unknown, user: AuthUser) {
src/modules/rm/server/lotAllocations.ts:299:  if (!hasAnyRole(user.role, ['Admin', 'Production'])) throw new UserError('Only Admin or Factory can re-allocate a lot.');
src/modules/rm/server/lotAllocations.ts:302:  if (!(await lotAllocTable())) throw new UserError('Lot allocation is not set up yet.');
src/modules/rm/server/lotAllocations.ts:303:  const n = await prisma.$executeRaw(sql`UPDATE rm_lot_allocations SET active = false WHERE lot_id = ${lotId} AND active AND basis = 'MANUAL'`);
src/modules/rm/server/lotAllocations.ts:304:  await prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: lotId, fieldName: 'allocation (back to automatic)', oldValue: `${n} manual r
src/modules/rm/server/lotAllocations.ts:305:  const note = await allocateAndReserve([lotId], user);
src/modules/rm/server/lotAllocations.ts:306:  return { lotId, note };
src/modules/rm/server/lotAllocations.ts:317:/** "Allocated to" per lot (order PO no., bars, kg, basis), from the shared reader. */
src/modules/rm/server/lotAllocations.ts:318:export async function lotAllocationViews(lotIds: number[]): Promise<Map<number, LotAllocView[]>> {
src/modules/rm/server/lotAllocations.ts:320:  if (!lotIds.length) return out;
src/modules/rm/server/lotAllocations.ts:321:  const shares = await lotShares(lotIds).catch(() => new Map());
src/modules/rm/server/lotAllocations.ts:324:  for (const [lotId, list] of shares) out.set(lotId, list.map((s: { orderId: number | null; bars: number; kg: number; basis: string }) => ({ orderId: s.orde
src/modules/rm/server/lotAllocations.ts:328:/** Re-allocate modal: the lot, its current shares and the orders it can go to (current, indent, receipt, live orders using the section). */
src/modules/rm/server/lotAllocations.ts:329:export async function lotAllocationOptions(lotId: number) {
src/modules/rm/server/lotAllocations.ts:330:  const [lot] = await loadLots([lotId]);
src/modules/rm/server/lotAllocations.ts:331:  if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/lotAllocations.ts:332:  const cur = (await lotAllocationViews([lotId])).get(lotId) ?? [];
src/modules/rm/server/lotAllocations.ts:334:  const extra = [lot.receipt_order_id, lot.indent_order_id, ...cur.map((c) => c.orderId)].filter((x): x is number => !!x);
src/modules/rm/server/lotAllocations.ts:339:           WHERE u.id = (SELECT max(x.id) FROM bom_uploads x WHERE x.order_id = o.id) AND p.section_key = ${lot.section_key}))
src/modules/rm/server/lotAllocations.ts:342:    lotId,
src/modules/rm/server/lotAllocations.ts:343:    sectionKey: lot.section_key,
src/modules/rm/server/lotAllocations.ts:344:    lengthMm: lot.measured_length_mm,
src/modules/rm/server/lotAllocations.ts:345:    bars: lot.nos,
src/modules/rm/server/lotAllocations.ts:346:    kgPerBar: r3(kgPerBarOf(lot)),
src/modules/rm/server/lotDecisions.ts:10:// Point 6 (Puja 06-12-2026): a lot waiting for a decision – Pending mapping, on hold for the vendor's reply (VENDOR_HOLD),
src/modules/rm/server/lotDecisions.ts:12:// USE (accept the whole lot; short = accept re-planned with a debit note), DEBIT_NOTE (accepted on a debit note),
src/modules/rm/server/lotDecisions.ts:13:// REJECT (whole lot). It is stored as an override (remark kept by every later re-mapping), then the lots are re-allocated.
src/modules/rm/server/lotDecisions.ts:18:export async function decideLot(lotId: number, decisionIn: unknown, remarkIn: unknown, user: AuthUser) {
src/modules/rm/server/lotDecisions.ts:19:  if (!isAdminRole(user.role)) throw new UserError('Only an Admin can decide a lot.');
src/modules/rm/server/lotDecisions.ts:26:      const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId }, include: { receipt: { select: { id: true, orderId: true } } } });
src/modules/rm/server/lotDecisions.ts:27:      if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/lotDecisions.ts:28:      await lockOrder(tx, lot.receipt.orderId);
src/modules/rm/server/lotDecisions.ts:29:      const next = decision === 'USE' ? (lot.lengthStatus === 'SHORT' ? 'ACCEPTED_REPLANNED' : 'ACCEPTED') : decision === 'DEBIT_NOTE' ? 'DEBIT_NOTE' : 'REJECT
src/modules/rm/server/lotDecisions.ts:30:      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { decision: next, overrideRemark: remark, overrideByName: user.name } });
src/modules/rm/server/lotDecisions.ts:31:      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision (flag decided)', `${lot.decision}${lot.overrideRemark ? `: ${lot.overrideRemark}` : ''}`, `${de
src/modules/rm/server/lotDecisions.ts:32:      // An open "Proposed reject – Puja decides" review of the lot is closed by the same decision.
src/modules/rm/server/lotDecisions.ts:33:      const rv = await tx.rmLotReview.findUnique({ where: { lotId } });
src/modules/rm/server/lotDecisions.ts:38:      await tx.rmReceipt.update({ where: { id: lot.receipt.id }, data: { updatedAt: new Date() } });
src/modules/rm/server/lotDecisions.ts:39:      await remapOrder(tx, lot.receipt.orderId);
src/modules/rm/server/lotDecisions.ts:40:      return { lotId, orderId: lot.receipt.orderId, decision: next };
src/modules/rm/server/lotDecisions.ts:57:  lotId: number;
src/modules/rm/server/lotDecisions.ts:76: * Lots waiting for a decision (flags to Puja): PENDING, VENDOR_HOLD, or over / short tolerance with no decision
src/modules/rm/server/lotDecisions.ts:79:export async function pendingLotFlags(limit = 300): Promise<PendingLotFlag[]> {
src/modules/rm/server/lotDecisions.ts:81:    { lot_id: number; receipt_id: number; receipt_no: string; receipt_date: Date; order_id: number; po_number: string; supplier: string | null; section: string
src/modules/rm/server/lotDecisions.ts:83:    SELECT l.id AS lot_id, r.id AS receipt_id, r.receipt_no, r.receipt_date, r.order_id, o.po_number, r.supplier,
src/modules/rm/server/lotDecisions.ts:86:    FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id
src/modules/rm/server/lotDecisions.ts:100:      lotId: r.lot_id,
src/modules/rm/server/receipts.ts:21:  type LotDecision,
src/modules/rm/server/receipts.ts:22:  type LotRow,
src/modules/rm/server/receipts.ts:24:  type ReceiptLotView,
src/modules/rm/server/receipts.ts:33:import { nablOpenLots } from '@/modules/qa/server/service';
src/modules/rm/server/receipts.ts:38:import { allocateAndReserve, lotAllocationViews, orderLotIds, type LotAllocView } from './lotAllocations';
src/modules/rm/server/receipts.ts:131:type LotRowDb = Awaited<ReturnType<typeof prisma.rmReceiptLot.findMany>>[number];
src/modules/rm/server/receipts.ts:134: * Mapping input of the order's lots: kg/m, the planned pattern of the ordered length (latest
src/modules/rm/server/receipts.ts:138:  const keys = [...new Set(lots.map((l) => l.sectionKey))];
src/modules/rm/server/receipts.ts:149:  return lots.map((l) => ({
src/modules/rm/server/receipts.ts:159:    // An Admin override (remark set) keeps its decision; old DEBIT_NOTE entries and lots on hold for the vendor's reply
src/modules/rm/server/receipts.ts:161:    overrideDecision: l.overrideRemark || l.decision === 'DEBIT_NOTE' || l.decision === 'VENDOR_HOLD' ? (l.decision as Exclude<LotDecision, 'DELETED'>) : null,
src/modules/rm/server/receipts.ts:166: * Map every lot of the order against the open demand of its section: this order's BOM pieces
src/modules/rm/server/receipts.ts:171:  // Deleted lots (entry delete approved, Puja 07-12-2026) are never mapped / re-decided again.
src/modules/rm/server/receipts.ts:172:  const lots = await tx.rmReceiptLot.findMany({ where: { receipt: { orderId }, decision: { not: 'DELETED' } }, orderBy: { id: 'asc' } });
src/modules/rm/server/receipts.ts:183:  const keys = [...new Set(lots.map((l) => l.sectionKey))];
src/modules/rm/server/receipts.ts:194:  const mapIn = await lotInputs(tx, orderId, input, lots);
src/modules/rm/server/receipts.ts:205:/** Re-run the mapping and store each lot's decision, reason, mapping and debit note value. */
src/modules/rm/server/receipts.ts:209:    // Not swallowed (Puja 06-12-2026): the reason is stored on every lot still pending, e.g. "Pending – BOM draft (validate BOM)".
src/modules/rm/server/receipts.ts:211:    await tx.rmReceiptLot.updateMany({ where: { receipt: { orderId }, decision: 'PENDING', overrideRemark: null }, data: { decisionReason: reason } });
src/modules/rm/server/receipts.ts:214:  for (const m of run.result.lots) {
src/modules/rm/server/receipts.ts:215:    await tx.rmReceiptLot.update({
src/modules/rm/server/receipts.ts:216:      where: { id: m.lotId },
src/modules/rm/server/receipts.ts:234:  const n = await prisma.rmReceiptLot.count({ where: { receipt: { orderId } } });
src/modules/rm/server/receipts.ts:268:/** GRN with its lots. Every lot is saved as "Received – pending mapping", then auto-mapped (no rejection at entry). */
src/modules/rm/server/receipts.ts:272:  const rawSections = (Array.isArray(i.lots) ? (i.lots as Input[]) : []).map((l) => String(l?.section ?? '').trim()).filter(Boolean);
src/modules/rm/server/receipts.ts:302:    const rawLots = (Array.isArray(i.lots) ? i.lots : []) as Input[];
src/modules/rm/server/receipts.ts:303:    const lots = rawLots
src/modules/rm/server/receipts.ts:306:        const label = `Lot ${n + 1}`;
src/modules/rm/server/receipts.ts:332:    if (lots.length === 0) throw new UserError('Add at least one lot (section, lengths, nos).');
src/modules/rm/server/receipts.ts:334:    await assertPlausibleWeights(lots.map((l, n) => ({ label: `Lot ${n + 1} (${l.sectionLabel})`, sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, nos: l.n
src/modules/rm/server/receipts.ts:336:    // Lot kg = standard kg (length × nos × section master kg/m); the typed weighbridge kg is kept apart (weighed_kg).
src/modules/rm/server/receipts.ts:337:    const weighed = lots.map((l) => {
src/modules/rm/server/receipts.ts:364:        lots: { create: lots },
src/modules/rm/server/receipts.ts:368:    await audit(tx, user, 'rm_receipts', receipt.id, 'ALL_FIELDS', 'NONE (New Record)', { orderId, receiptNo, indentId, vendorId: vendor.id, vendor: vendor.name, 
src/modules/rm/server/receipts.ts:370:      const ids = (await tx.rmReceiptLot.findMany({ where: { receiptId: receipt.id }, orderBy: { id: 'asc' }, select: { id: true } })).map((l) => l.id);
src/modules/rm/server/receipts.ts:371:      await saveWeighedKg(tx, ids.map((id, n) => ({ lotId: id, kg: weighed[n] ?? null })));
src/modules/rm/server/receipts.ts:376:    if ('error' in run) notes.push(`Lots saved as "Received – pending mapping": ${run.error}`);
src/modules/rm/server/receipts.ts:378:      const newIds = new Set((await tx.rmReceiptLot.findMany({ where: { receiptId: receipt.id }, select: { id: true } })).map((l) => l.id));
src/modules/rm/server/receipts.ts:379:      const mine = run.result.lots.filter((m) => newIds.has(m.lotId));
src/modules/rm/server/receipts.ts:382:      if (rp.length) notes.push(`${rp.length} short lot(s) accepted re-planned (debit note for the short length).`);
src/modules/rm/server/receipts.ts:383:      if (rj.length) notes.push(`${rj.length} lot(s) rejected in whole: ${rj.map((m) => `${m.sectionLabel} ${m.measuredLengthMm} mm x ${m.nos}`).join(', ')}. See 
src/modules/rm/server/receipts.ts:385:    const over = lots.filter((l) => l.lengthStatus === 'OVER_TOL');
src/modules/rm/server/receipts.ts:386:    if (over.length) notes.push(`${over.length} lot(s) longer than ordered + ${settings.tolPlusMm} mm: accepted, check the supplier's invoice weight.`);
src/modules/rm/server/receipts.ts:389:  // Lots -> orders (Puja 06-12-2026): indent line's order first, then other orders by priority, the rest Free stock. The
src/modules/rm/server/receipts.ts:391:  const lotIds = (await prisma.rmReceiptLot.findMany({ where: { receiptId: saved.id }, select: { id: true } })).map((l) => l.id);
src/modules/rm/server/receipts.ts:392:  const a = await allocateAndReserve(lotIds, user, [orderId]);
src/modules/rm/server/receipts.ts:397: * BOM marked ✓ Correct (DRAFT -> CORRECT, Puja 06-12-2026): lots left "Pending – BOM draft" are mapped now, allocated,
src/modules/rm/server/receipts.ts:403:    if (!(await prisma.rmReceiptLot.count({ where: { receipt: { orderId } } }))) return null;
src/modules/rm/server/receipts.ts:408:    if ('error' in run) notes.push(`Lots not mapped: ${run.error}`);
src/modules/rm/server/receipts.ts:414:    notes.push(`RM lots not re-mapped: ${(e as Error).message}`);
src/modules/rm/server/receipts.ts:419:/** Re-run the allocation of the order's lots after a remap (other orders' reservations re-run; this order's by the caller). */
src/modules/rm/server/receipts.ts:421:  return allocateAndReserve(await orderLotIds(orderId), user, [orderId]);
src/modules/rm/server/receipts.ts:425: * Lot decision change. "AUTO" (or the same decision) only sets the debit note no; "AUTO" also
src/modules/rm/server/receipts.ts:426: * clears an override. Any other decision is an Admin override of the WHOLE lot with a remark (audited).
src/modules/rm/server/receipts.ts:428:export async function updateLot(lotId: number, i: Input, user: AuthUser) {
src/modules/rm/server/receipts.ts:430:    const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId }, include: { receipt: { select: { id: true, orderId: true } } } });
src/modules/rm/server/receipts.ts:431:    if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/receipts.ts:432:    if (lot.decision === 'DELETED') throw new UserError('This lot was deleted (approved) – it is kept only for the audit.');
src/modules/rm/server/receipts.ts:433:    await lockOrder(tx, lot.receipt.orderId);
src/modules/rm/server/receipts.ts:437:    if (wanted === 'AUTO' || wanted === lot.decision) {
src/modules/rm/server/receipts.ts:438:      const clear = wanted === 'AUTO' && (!!lot.overrideRemark || lot.decision === 'VENDOR_HOLD');
src/modules/rm/server/receipts.ts:440:      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { debitNoteNo, ...(clear ? { overrideRemark: null, overrideByName: null, decision: 'PENDING' } : 
src/modules/rm/server/receipts.ts:441:      if (debitNoteNo !== lot.debitNoteNo) await audit(tx, user, 'rm_receipt_lots', lotId, 'debit_note_no', lot.debitNoteNo, debitNoteNo);
src/modules/rm/server/receipts.ts:442:      if (clear) await audit(tx, user, 'rm_receipt_lots', lotId, 'override', `${lot.decision}: ${lot.overrideRemark}`, 'cleared (auto decision)');
src/modules/rm/server/receipts.ts:444:      if (!isAdminRole(user.role)) throw new UserError('Only an Admin can override the lot decision.');
src/modules/rm/server/receipts.ts:447:      if (lot.lengthStatus === 'SHORT' && wanted === 'ACCEPTED') throw new UserError('A short lot cannot be accepted as is (no negative tolerance). Use Accept –
src/modules/rm/server/receipts.ts:448:      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { decision: wanted, overrideRemark: remark, overrideByName: user.name, debitNoteNo } });
src/modules/rm/server/receipts.ts:449:      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision (Admin override)', `${lot.decision} (auto ${lot.autoDecision ?? '–'})`, `${wanted}: ${remark}`);
src/modules/rm/server/receipts.ts:451:    await tx.rmReceipt.update({ where: { id: lot.receipt.id }, data: { updatedAt: new Date() } });
src/modules/rm/server/receipts.ts:452:    await remapOrder(tx, lot.receipt.orderId);
src/modules/rm/server/receipts.ts:453:    return { id: lotId, orderId: lot.receipt.orderId };
src/modules/rm/server/receipts.ts:460: * Edit a received lot from "Entries done" (user 05-12-2026): length received, pieces, actual weight, heat no.
src/modules/rm/server/receipts.ts:462: * reservation are re-run. Refused once the lot has QA records or NCRs.
src/modules/rm/server/receipts.ts:464:export async function editReceiptLot(lotId: number, i: Input, user: AuthUser) {
src/modules/rm/server/receipts.ts:467:    const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId }, include: { receipt: { select: { id: true, orderId: true, receiptNo: true } } } });
src/modules/rm/server/receipts.ts:468:    if (!lot) throw new UserError('Lot not found.');
src/modules/rm/server/receipts.ts:469:    await lockOrder(tx, lot.receipt.orderId);
src/modules/rm/server/receipts.ts:470:    const [qa, ncr] = await Promise.all([tx.qaRecord.count({ where: { lotType: 'RM_LOT', lotId } }), tx.qaNcr.count({ where: { lotType: 'RM_LOT', lotId } })]);
src/modules/rm/server/receipts.ts:471:    if (qa || ncr) throw new UserError(`Lot of ${lot.receipt.receiptNo} is in use (${qa} QA record(s), ${ncr} NCR(s)) – it cannot be edited.`);
src/modules/rm/server/receipts.ts:476:    await assertPlausibleWeights([{ label: lot.receipt.receiptNo, sectionKey: lot.sectionKey, lengthMm: measured, nos, wtKg }]);
src/modules/rm/server/receipts.ts:477:    // Lot kg = standard kg; the typed figure is the weighbridge kg (kept apart, information only).
src/modules/rm/server/receipts.ts:478:    const lw = lotWeights({ typedKg: wtKg, lengthMm: measured, nos, kgPerM: (await kgPerMOf([lot.sectionKey])).get(lot.sectionKey) ?? null });
src/modules/rm/server/receipts.ts:480:      await saveWeighedKg(tx, [{ lotId, kg: lw.weighedKg }]);
src/modules/rm/server/receipts.ts:481:      await audit(tx, user, 'rm_receipt_lots', lotId, 'weighbridge kg (information)', null, lw.weighedKg);
src/modules/rm/server/receipts.ts:483:    const next ={ measuredLengthMm: measured, nos, wtKg: lw.wtKg, heatNo, lengthStatus: lengthStatusOf(lot.orderedLengthMm, measured, settings.tolPlusMm, await su
src/modules/rm/server/receipts.ts:484:    const was: Record<string, unknown> = { measuredLengthMm: lot.measuredLengthMm, nos: lot.nos, wtKg: lot.wtKg === null ? null : Number(lot.wtKg), heatNo: lot.he
src/modules/rm/server/receipts.ts:485:    const names: Record<string, string> = { measuredLengthMm: 'length received (mm)', nos: 'pieces', wtKg: 'lot kg (standard)', heatNo: 'heat no' };
src/modules/rm/server/receipts.ts:488:    await tx.rmReceiptLot.update({ where: { id: lotId }, data: next });
src/modules/rm/server/receipts.ts:489:    for (const k of changed) await audit(tx, user, 'rm_receipt_lots', lotId, names[k], was[k], (next as Record<string, unknown>)[k]);
src/modules/rm/server/receipts.ts:490:    await tx.rmReceipt.update({ where: { id: lot.receipt.id }, data: { updatedAt: new Date() } });
src/modules/rm/server/receipts.ts:491:    await remapOrder(tx, lot.receipt.orderId);
src/modules/rm/server/receipts.ts:492:    return { orderId: lot.receipt.orderId, receiptNo: lot.receipt.receiptNo, changed: changed.map((k) => names[k]) };
src/modules/rm/server/receipts.ts:504:/** Last edit per receipt lot (who + when + what), for the "Entries done" table. */
src/modules/rm/server/receipts.ts:505:export async function lastLotEdits(lotIds: number[]) {
src/modules/rm/server/receipts.ts:506:  if (!lotIds.length) return new Map<number, { at: Date; by: string | null; field: string; from: string | null; to: string | null }>();
src/modules/rm/server/receipts.ts:507:  const logs = await prisma.editLog.findMany({ where: { tableName: 'rm_receipt_lots', recordId: { in: lotIds } }, orderBy: { id: 'desc' }, select: { recordId: tru
src/modules/rm/server/receipts.ts:514: * Admin: delete a (trial) receipt and reverse what it added (user 04-12-2026): its lots (= the bars it put in stock and
src/modules/rm/server/receipts.ts:515: * their indent-line mapping), TC documents + heats, TC / NABL status, lot reviews, incoming checks, vendor notice,
src/modules/rm/server/receipts.ts:516: * lot grades and the unsent receipt-note messages; then the order's bar reservation is re-run. Refused when the lots
src/modules/rm/server/receipts.ts:521:    const r = await tx.rmReceipt.findUnique({ where: { id }, include: { lots: true } });
src/modules/rm/server/receipts.ts:524:    const lotIds = r.lots.map((l) => l.id);
src/modules/rm/server/receipts.ts:525:    const [qa, ncr] = lotIds.length
src/modules/rm/server/receipts.ts:526:      ? await Promise.all([tx.qaRecord.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } }), tx.qaNcr.count({ where: { lotType: 'RM_LOT', lotId: { in: l
src/modules/rm/server/receipts.ts:528:    if (qa || ncr) throw new UserError(`Receipt ${r.receiptNo} is in use (${qa} QA record(s), ${ncr} NCR(s) on its lots) – it cannot be deleted.`);
src/modules/rm/server/receipts.ts:534:      lotIds.length ? tx.rmLotReview.findMany({ where: { lotId: { in: lotIds } } }) : Promise.resolve([]),
src/modules/rm/server/receipts.ts:535:      lotIds.length ? tx.stockLotGrade.findMany({ where: { lotType: 'RECEIPT', lotId: { in: lotIds } } }) : Promise.resolve([]),
src/modules/rm/server/receipts.ts:538:    if (lotIds.length) {
src/modules/rm/server/receipts.ts:539:      await tx.rmLotReview.deleteMany({ where: { lotId: { in: lotIds } } });
src/modules/rm/server/receipts.ts:540:      await tx.stockLotGrade.deleteMany({ where: { lotType: 'RECEIPT', lotId: { in: lotIds } } });
src/modules/rm/server/receipts.ts:548:    await tx.rmReceipt.delete({ where: { id } }); // lots cascade (stock + indent-line mapping go with them)
src/modules/rm/server/receipts.ts:554:      reversed: { lots: lotIds.length, bars: r.lots.reduce((t, l) => t + l.nos, 0), tcDocs: tcDocs.length, heats: tcDocs.reduce((t, d) => t + d.heats.length, 0), 
src/modules/rm/server/receipts.ts:557:  // Bars of the deleted lots leave the reservation: re-run the order's reservation (as after any lot change).
src/modules/rm/server/receipts.ts:570:  const r = await prisma.rmReceipt.findUnique({ where: { id }, include: { lots: true, order: { select: { poNumber: true } } } });
src/modules/rm/server/receipts.ts:572:  const lotIds = r.lots.map((l) => l.id);
src/modules/rm/server/receipts.ts:576:    lotIds.length ? prisma.qaRecord.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } }) : 0,
src/modules/rm/server/receipts.ts:577:    lotIds.length ? prisma.qaNcr.count({ where: { lotType: 'RM_LOT', lotId: { in: lotIds } } }) : 0,
src/modules/rm/server/receipts.ts:579:  return { id, receiptNo: r.receiptNo, date: day(r.receiptDate), supplier: r.supplier, poNumber: r.order.poNumber, lots: r.lots.map((l) => `${l.sectionLabel ?? l.
src/modules/rm/server/receipts.ts:586: * Each lot matched against the supplier order of its indent line (same section + ordered length):
src/modules/rm/server/receipts.ts:590:async function supplierOrderMatch(orderId: number, receipts: { id: number; indentId: number | null; supplier: string | null; lots: { id: number; sectionKey: strin
src/modules/rm/server/receipts.ts:591:  const out = new Map<number, ReceiptLotView['orderMatch']>();
src/modules/rm/server/receipts.ts:607:    const { byLot } = matchReceipts(
src/modules/rm/server/receipts.ts:609:      recs.flatMap((r) => r.lots.map((l) => ({ id: l.id, sectionKey: l.sectionKey, orderedLengthMm: l.orderedLengthMm, nos: l.nos, wtKg: n(l.wtKg), supplier: r.su
src/modules/rm/server/receipts.ts:611:    for (const [lotId, m] of byLot) {
src/modules/rm/server/receipts.ts:613:      out.set(lotId, { flag: m.flag, message: m.message, orderedTo: labels.join('; ') || null });
src/modules/rm/server/receipts.ts:623:    include: { lots: { orderBy: { id: 'asc' } }, indent: { select: { indentNo: true } } },
src/modules/rm/server/receipts.ts:626:  const nabl = await nablOpenLots(prisma, { rmLotIds: rows.flatMap((r) => r.lots.filter((l) => l.decision !== 'REJECTED').map((l) => l.id)) });
src/modules/rm/server/receipts.ts:627:  const weighed = await import('./receiptWeight').then((m) => m.weighedKgOf(rows.flatMap((r) => r.lots.map((l) => l.id)))).catch(() => new Map<number, number>());
src/modules/rm/server/receipts.ts:628:  const allocs = await lotAllocationViews(rows.flatMap((r) => r.lots.map((l) => l.id))).catch(() => new Map<number, LotAllocView[]>());
src/modules/rm/server/receipts.ts:642:    lots: r.lots.map((l) => ({
src/modules/rm/server/receipts.ts:652:      nablFlag: nabl.rmLots.has(l.id),
src/modules/rm/server/receipts.ts:654:      decision: l.decision as LotDecision,
src/modules/rm/server/receipts.ts:655:      autoDecision: (l.autoDecision as LotDecision | null) ?? null,
src/modules/rm/server/receipts.ts:659:      mapping: (l.mapping as unknown as LotMapping | null) ?? null,
src/modules/rm/server/receipts.ts:674:  /** Usable lots at plan time; a different signature now means the plan is stale. */
src/modules/rm/server/receipts.ts:678:/** Usable lots: Accept, Accept – re-planned (debit note) and old debit-note lots. Rejected / pending lots are not cut. */
src/modules/rm/server/receipts.ts:679:async function usableLots(tx: Tx | typeof prisma, orderId: number) {
src/modules/rm/server/receipts.ts:680:  const lots = await tx.rmReceiptLot.findMany({
src/modules/rm/server/receipts.ts:685:  const signature = lots.map((l) => `${l.sectionKey}:${l.measuredLengthMm}:${l.nos}`).join(',');
src/modules/rm/server/receipts.ts:686:  return { lots: lots.map((l) => ({ sectionKey: l.sectionKey, lengthMm: l.measuredLengthMm, nos: l.nos })), signature };
src/modules/rm/server/receipts.ts:690: * Cutting plan from the lot mapping: patterns of the usable lots, marks balance of this order,
src/modules/rm/server/receipts.ts:695:  const usable = run.result.lots.filter((m) => (USABLE_DECISIONS as readonly string[]).includes(m.decision));
src/modules/rm/server/receipts.ts:745:/** Plan the BOM on the RM actually received (accepted lots) and save it as the order's current cutting plan. */
src/modules/rm/server/receipts.ts:749:    // Latest receipts and the open demand decide every lot first (Puja 28-11).
src/modules/rm/server/receipts.ts:752:    const { lots, signature } = await usableLots(tx, orderId);
src/modules/rm/server/receipts.ts:753:    if (lots.length === 0) throw new UserError('No accepted RM lots: every lot is rejected or pending. See the reason on each lot.');
src/modules/rm/server/receipts.ts:754:    // The cutting plan follows the lot mapping (same patterns the decision was taken on).
src/modules/rm/server/receipts.ts:781:      lots: lots.length,
src/modules/rm/server/receipts.ts:794:    usableLots(prisma, orderId),
src/modules/rm/server/receipts.ts:832:    const { signature } = await usableLots(tx, p.orderId);
src/modules/rm/server/receipts.ts:857:// ------------------------------------------------------------- cross-order lot list
src/modules/rm/server/receipts.ts:862:  from: sql`rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id JOIN orders o ON o.id = r.order_id JOIN "docket-party-name" d ON d.id = o.docket_id`,
src/modules/rm/server/receipts.ts:880:    decision: txt(sql`(CASE l.decision WHEN 'REJECTED' THEN 'Reject (whole lot)' WHEN 'DEBIT_NOTE' THEN 'Accepted on debit note' WHEN 'ACCEPTED_REPLANNED' THEN 'A
src/modules/rm/server/receipts.ts:888:  count(*) FILTER (WHERE l.length_status = 'SHORT')::int AS "shortLots",
src/modules/rm/server/receipts.ts:894:export async function listLots(query: TableQuery): Promise<TablePage<LotRow, LotsMeta>> {
src/modules/rm/server/receipts.ts:895:  const { rows, agg } = await fetchPage<LotRow, LotsMeta & { total: number }>(LOT_SPEC, query, LOT_AGG, lotExtra(query));
src/modules/rm/server/receiptWeight.ts:8:// Receipt weight check (Fix 16, Puja 06-12-2026): a typed (weighed) lot weight further from the standard weight
src/modules/rm/server/receiptWeight.ts:10:// typed in MT, a truck total typed on every row, or a per-piece weight never becomes the lot's kg.
src/modules/rm/server/receiptWeight.ts:39:/** Refuses typed lot weights outside the gross limit (one message per bad lot). */
src/modules/rm/server/receiptWeight.ts:40:export async function assertPlausibleWeights(lots: { label: string; sectionKey: string; lengthMm: number; nos: number; wtKg: number | null | undefined }[]): P
src/modules/rm/server/receiptWeight.ts:41:  const typed = lots.filter((l) => l.wtKg !== null && l.wtKg !== undefined && l.wtKg > 0);
src/modules/rm/server/receiptWeight.ts:48:// ---------------------------------------------------------------- lot kg = standard kg; weighbridge kg kept apart
src/modules/rm/server/receiptWeight.ts:49:// Puja 06-12-2026 ("902 bars show only ~1.95 MT"; CLAUDE.md "Weights are standard, never typed"): the lot's kg
src/modules/rm/server/receiptWeight.ts:50:// (rm_receipt_lots.wt_kg) is always the standard kg = measured length × nos × section master kg/m. A typed weighbridge
src/modules/rm/server/receiptWeight.ts:51:// figure goes to rm_receipt_lots.weighed_kg (migration 20261211170000) as information, shown with its difference.
src/modules/rm/server/receiptWeight.ts:57:  const r = await prisma.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'rm_receipt_lots' AND column_
src/modules/rm/server/receiptWeight.ts:63:/** Stores the typed weighbridge kg of lots (no-op before the migration). Call only after hasWeighedKgColumn(). */
src/modules/rm/server/receiptWeight.ts:64:export async function saveWeighedKg(db: Db, rows: { lotId: number; kg: number | null }[]): Promise<void> {
src/modules/rm/server/receiptWeight.ts:65:  for (const r of rows) await db.$executeRaw`UPDATE rm_receipt_lots SET weighed_kg = ${r.kg} WHERE id = ${r.lotId}`;
src/modules/rm/server/receiptWeight.ts:68:/** Weighbridge kg per lot id (empty before the migration). */
src/modules/rm/server/receiptWeight.ts:69:export async function weighedKgOf(lotIds: number[]): Promise<Map<number, number>> {
src/modules/rm/server/receiptWeight.ts:70:  if (!lotIds.length || !(await hasWeighedKgColumn())) return new Map();
src/modules/rm/server/receiptWeight.ts:71:  const rows = await prisma.$queryRaw<{ id: number; kg: number | null }[]>`SELECT id, weighed_kg::float AS kg FROM rm_receipt_lots WHERE id = ANY(${lotIds}::i
src/modules/rm/server/storeStock.ts:7:import type { StockLot, StockUse } from '@/lib/planning/cutting';
src/modules/rm/server/storeStock.ts:9:import { nablOpenLots } from '@/modules/qa/server/service';
src/modules/rm/server/storeStock.ts:65:  const nabl = await nablOpenLots(prisma, { stockIds: rows.filter((r) => r.active).map((r) => r.id) });
src/modules/rm/server/storeStock.ts:107:/** Add a lot, or edit one (id given). */
src/modules/rm/server/storeStock.ts:164:/** Active, unreserved stock of these sections, as planner lots (the note carries store#id for the deduction on issue). */
src/modules/rm/server/storeStock.ts:165:export async function stockLotsFor(tx: Tx, sectionKeys: string[]): Promise<StockLot[]> {
src/modules/rm/ui/CrossOrderPages.tsx:5:import { INDENT_COLUMNS, LOT_COLUMNS, type IndentRow, type IndentsMeta, type LotRow, type LotsMeta } from '../columns';
src/modules/rm/ui/CrossOrderPages.tsx:63:/** /planning/receipt: every RM lot received, with length check and decision. */
src/modules/rm/ui/CrossOrderPages.tsx:69:      ? { ...c, render: poLink<LotRow> }
src/modules/rm/ui/CrossOrderPages.tsx:71:        ? { ...c, render: (r: LotRow) => <Badge tone={LEN_TONE[r.lengthStatus] ?? 'slate'}>{r.lengthStatus}</Badge> }
src/modules/rm/ui/CrossOrderPages.tsx:75:              render: (r: LotRow) => (
src/modules/rm/ui/CrossOrderPages.tsx:85:                render: (r: LotRow) => (
src/modules/rm/ui/CrossOrderPages.tsx:88:                    {realloc && r.decision !== 'Reject (whole lot)' && <ReallocateButton lotId={r.id} label={`${r.receiptNo} · ${r.section} ${r.measuredLength
src/modules/rm/ui/CrossOrderPages.tsx:93:            ? { ...c, render: (r: LotRow) => <span className={r.diffMm < 0 ? 'font-semibold text-rose-700' : ''}>{r.diffMm > 0 ? `+${r.diffMm}` : r.diffMm}</sp
src/modules/rm/ui/CrossOrderPages.tsx:100:        text="Every RM lot received with its measured length. Short lots must be rejected or taken on a debit note. Add receipts and re-plan from each order's
src/modules/rm/ui/CrossOrderPages.tsx:102:      <ServerTable<LotRow, LotsMeta>
src/modules/rm/ui/CrossOrderPages.tsx:103:        tableId="rm-lots"
src/modules/rm/ui/CrossOrderPages.tsx:113:            <Kpi label="Lots" value={fmtNum(total, 0)} />
src/modules/rm/ui/CrossOrderPages.tsx:117:              label="Short lots"
src/modules/rm/ui/CrossOrderPages.tsx:118:              value={fmtNum(meta?.shortLots, 0)}
src/modules/rm/ui/CrossOrderPages.tsx:119:              tone={meta?.shortLots ? 'red' : undefined}
src/modules/rm/ui/LotAllocation.tsx:13:// "Allocated to" per received lot (Puja 06-12-2026): order (PO no.), bars, kg, basis; Re-allocate = bars per order + Free.
src/modules/rm/ui/LotAllocation.tsx:17:/** Admin / Factory may re-allocate a lot. */
src/modules/rm/ui/LotAllocation.tsx:41:type Opts = { lotId: number; sectionKey: string; lengthMm: number; bars: number; kgPerBar: number; current: LotAllocShare[]; orders: { id: number; poNumber: stri
src/modules/rm/ui/LotAllocation.tsx:44:export function ReallocateButton({ lotId, label, onDone }: { lotId: number; label: string; onDone: () => void }) {
src/modules/rm/ui/LotAllocation.tsx:53:          lotId={lotId}
src/modules/rm/ui/LotAllocation.tsx:66:function ReallocateModal({ lotId, label, onClose, onSaved }: { lotId: number; label: string; onClose: () => void; onSaved: () => void }) {
src/modules/rm/ui/LotAllocation.tsx:75:    void lotAllocationOptionsAction(lotId).then((r) => {
src/modules/rm/ui/LotAllocation.tsx:83:  }, [lotId]);
src/modules/rm/ui/LotAllocation.tsx:94:      lotId,
src/modules/rm/ui/LotAllocation.tsx:106:    const r = await resetLotAllocationAction(lotId, reason);
src/modules/rm/ui/LotAllocation.tsx:113:    <Modal title={`Re-allocate lot: ${label}`} onClose={onClose} wide>
src/modules/rm/ui/LotAllocation.tsx:177:            <label className={labelCls} htmlFor={`ra-why-${lotId}`}>Reason (goes to the Audit Log)</label>
src/modules/rm/ui/LotAllocation.tsx:178:            <input id={`ra-why-${lotId}`} maxLength={500} className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} />
src/modules/rm/ui/LotMappingPanel.tsx:4:import { describeLotPattern } from '@/lib/planning/lotMapping';
src/modules/rm/ui/LotMappingPanel.tsx:5:import type { ReceiptLotView, ReceiptMappingView, ReceiptView } from '../columns';
src/modules/rm/ui/LotMappingPanel.tsx:12:/** Production cannot decide a lot (Admin approval, Puja 28-11): request reject / accept with the decision wanted. */
src/modules/rm/ui/LotMappingPanel.tsx:13:function LotRequest({ lot, orderId }: { lot: ReceiptLotView; orderId: number }) {
src/modules/rm/ui/LotMappingPanel.tsx:14:  const [decision, setDecision] = useState(lot.lengthStatus === 'SHORT' ? 'ACCEPTED_REPLANNED' : 'REJECTED');
src/modules/rm/ui/LotMappingPanel.tsx:20:      payload={{ lotId: lot.id, lotLabel: `${lot.sectionLabel ?? lot.sectionKey} ${lot.measuredLengthMm} mm x ${lot.nos}` }}
src/modules/rm/ui/LotMappingPanel.tsx:24:          <label className={labelCls} htmlFor={`lr-${lot.id}`}>Decision wanted (whole lot)</label>
src/modules/rm/ui/LotMappingPanel.tsx:25:          <select id={`lr-${lot.id}`} className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
src/modules/rm/ui/LotMappingPanel.tsx:26:            <option value="REJECTED">Reject the lot</option>
src/modules/rm/ui/LotMappingPanel.tsx:28:            {lot.lengthStatus !== 'SHORT' && <option value="ACCEPTED">Accept</option>}
src/modules/rm/ui/LotMappingPanel.tsx:38:const plannedText = (l: ReceiptLotView) => {
src/modules/rm/ui/LotMappingPanel.tsx:43:/** Result screen of a receipt (Puja 28-11): per section, lot by lot, then what goes back / what is short / debit notes. */
src/modules/rm/ui/LotMappingPanel.tsx:45:  const lots = receipts.flatMap((r) => r.lots.map((l) => ({ ...l, receiptNo: r.receiptNo })));
src/modules/rm/ui/LotMappingPanel.tsx:46:  if (lots.length === 0) return null;
src/modules/rm/ui/LotMappingPanel.tsx:47:  const bySection = new Map<string, typeof lots>();
src/modules/rm/ui/LotMappingPanel.tsx:48:  for (const l of lots) bySection.set(l.sectionLabel ?? l.sectionKey, [...(bySection.get(l.sectionLabel ?? l.sectionKey) ?? []), l]);
src/modules/rm/ui/LotMappingPanel.tsx:50:    <Card title="Auto-mapping of received lots">
src/modules/rm/ui/LotMappingPanel.tsx:52:        Every lot is mapped against the open demand of its section (this order first, then other open orders). Short lots are re-nested; the decision is for th
src/modules/rm/ui/LotMappingPanel.tsx:61:              head={['GRN', 'Lot length', 'Nos', 'Planned pattern', 'Re-planned pattern', 'Pcs +/–', 'Scrap kg', 'Scrap %', 'Decision', 'Reason', ...(canRequ
src/modules/rm/ui/LotMappingPanel.tsx:69:                  {l.mapping?.patterns.length ? l.mapping.patterns.map((p) => <div key={describeLotPattern(p)}>{describeLotPattern(p)}</div>) : '–'}
src/modules/rm/ui/LotMappingPanel.tsx:90:                ...(canRequest && orderId ? [<LotRequest key="rq" lot={l} orderId={orderId} />] : []),
src/modules/rm/ui/LotMappingPanel.tsx:109:            <h4 className="mb-1 text-xs font-bold text-slate-700">Debit notes for accepted short lots</h4>
src/modules/rm/ui/parts.tsx:35:/** Plain read-only table for small result sets (patterns, comparison, lots). */
src/modules/rm/ui/PlanningSettingsForm.tsx:26:  { key: 'replanScrapLimitPct', label: 'Re-plan scrap limit', unit: '%', help: 'RM receipt: a short lot is "Accept – re-planned" when re-nesting adds at
src/modules/rm/ui/ReceiptTab.tsx:29:  type ReceiptLotView,
src/modules/rm/ui/ReceiptTab.tsx:44:const emptyLot = (): LotDraft => ({ indentLineId: '', section: '', orderedLengthMm: '', measuredLengthMm: '', nos: '', wtKg: '', heatNo: '' });
src/modules/rm/ui/ReceiptTab.tsx:65:  const [editLot, setEditLot] = useState<ReceiptLotView | null>(null);
src/modules/rm/ui/ReceiptTab.tsx:93:  const allLots = receipts.flatMap((r) => r.lots);
src/modules/rm/ui/ReceiptTab.tsx:94:  const usable = allLots.filter((l) => (USABLE_DECISIONS as readonly string[]).includes(l.decision));
src/modules/rm/ui/ReceiptTab.tsx:101:        <Kpi label="Bars received" value={fmtNum(allLots.reduce((a, l) => a + l.nos, 0), 0)} />
src/modules/rm/ui/ReceiptTab.tsx:103:        <Kpi label="Short lots" value={fmtNum(allLots.filter((l) => l.lengthStatus === 'SHORT').length, 0)} tone={allLots.some((l) => l.lengthStatus === 'SHORT') ?
src/modules/rm/ui/ReceiptTab.tsx:123:          Enter only what actually came, lot by lot: section, measured length, nos (heat no and weight optional). Nothing is rejected at entry: every lot is auto-m
src/modules/rm/ui/ReceiptTab.tsx:124:          against the open demand and decided as a whole lot (Accept / Accept – re-planned with a debit note / Reject). Admin can override with a remark.
src/modules/rm/ui/ReceiptTab.tsx:147:                      if (window.confirm(`Delete receipt ${r.receiptNo} and its lots? It stays in the audit log.`)) void run(() => deleteReceiptAction(r.id));
src/modules/rm/ui/ReceiptTab.tsx:157:        {receipts.length > 0 && <ReceiptLotsTable receipts={receipts} kgm={opts?.sectionKgm ?? {}} canDecide={can(role, 'lot.decide')} onEdit={setEditLot} orderLab
src/modules/rm/ui/ReceiptTab.tsx:161:      <LotMappingPanel receipts={receipts} mapping={mapping} orderId={orderId} canRequest={!can(role, 'lot.decide') && can(role, 'receipt.edit')} />
src/modules/rm/ui/ReceiptTab.tsx:184:            {plan.stale && <Notice tone="amber">Receipts, lot decisions or the BOM changed after this plan. Click Re-plan to update it.</Notice>}
src/modules/rm/ui/ReceiptTab.tsx:264:      {editLot && (
src/modules/rm/ui/ReceiptTab.tsx:266:          lot={editLot}
src/modules/rm/ui/ReceiptTab.tsx:268:          onClose={() => setEditLot(null)}
src/modules/rm/ui/ReceiptTab.tsx:270:            setEditLot(null);
src/modules/rm/ui/ReceiptTab.tsx:296:  const [lots, setLots] = useState<LotDraft[]>([emptyLot()]);
src/modules/rm/ui/ReceiptTab.tsx:300:  const setLot = (i: number, k: keyof LotDraft, value: string) => setLots((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: value } : l)));
src/modules/rm/ui/ReceiptTab.tsx:322:    const r = await addReceiptAction(orderId, { ...v, vendorId, photos, millTcKey: millTc?.key ?? '', millTcName: millTc?.name ?? '', invoiceRate: money ? v.invoic
src/modules/rm/ui/ReceiptTab.tsx:412:            <span className={labelCls}>Lots (one row per section + length)</span>
src/modules/rm/ui/ReceiptTab.tsx:425:                {lots.map((l, i) => {
src/modules/rm/ui/ReceiptTab.tsx:432:                          aria-label={`Lot ${i + 1} PO line`}
src/modules/rm/ui/ReceiptTab.tsx:437:                            setLots((ls) => ls.map((x, j) => (j === i ? { ...x, indentLineId: e.target.value, ...(p ? { section: p.sectionKey, orderedLengthMm: Str
src/modules/rm/ui/ReceiptTab.tsx:447:                        <select aria-label={`Lot ${i + 1} section`} className={fieldCls} value={l.section} onChange={(e) => setLot(i, 'section', e.target.value)}>
src/modules/rm/ui/ReceiptTab.tsx:455:                        <input aria-label={`Lot ${i + 1} ordered length`} list={`ord-${i}`} inputMode="numeric" className={`${fieldCls} w-28`} value={l.orderedLeng
src/modules/rm/ui/ReceiptTab.tsx:463:                        <input aria-label={`Lot ${i + 1} measured length`} inputMode="numeric" className={`${fieldCls} w-28`} value={l.measuredLengthMm} onChange={
src/modules/rm/ui/ReceiptTab.tsx:466:                        <input aria-label={`Lot ${i + 1} nos`} inputMode="numeric" className={`${fieldCls} w-20`} value={l.nos} onChange={(e) => setLot(i, 'nos', e
src/modules/rm/ui/ReceiptTab.tsx:469:                        <input aria-label={`Lot ${i + 1} weight`} inputMode="decimal" className={`${fieldCls} w-24`} value={l.wtKg} onChange={(e) => setLot(i, 'wtK
src/modules/rm/ui/ReceiptTab.tsx:472:                        <input aria-label={`Lot ${i + 1} heat no`} maxLength={50} className={`${fieldCls} w-24`} value={l.heatNo} onChange={(e) => setLot(i, 'heatN
src/modules/rm/ui/ReceiptTab.tsx:476:                        {lots.length > 1 && (
src/modules/rm/ui/ReceiptTab.tsx:477:                          <button type="button" aria-label={`Remove lot ${i + 1}`} className="rounded p-1 text-slate-400 hover:text-rose-600" onClick={() => setLot
src/modules/rm/ui/ReceiptTab.tsx:488:          <Button type="button" variant="outline" className="mt-2" onClick={() => setLots((ls) => [...ls, emptyLot()])}>
src/modules/rm/ui/ReceiptTab.tsx:489:            <Plus /> Add lot
src/modules/rm/ui/ReceiptTab.tsx:491:          {lots.some((l) => previewStatus(l, opts.tolPlusMm) === 'SHORT') && (
src/modules/rm/ui/ReceiptTab.tsx:492:            <p className="mt-2 text-xs font-medium text-amber-800">Short lots are not rejected at entry: they are re-nested against the open demand and decided as 
src/modules/rm/ui/ReceiptTab.tsx:505:function LotDecisionModal({ lot, role, onClose, onSaved }: { lot: ReceiptLotView; role: string; onClose: () => void; onSaved: () => void }) {
src/modules/rm/ui/ReceiptTab.tsx:507:  const [decision, setDecision] = useState<string>(lot.overrideRemark ? lot.decision : 'AUTO');
src/modules/rm/ui/ReceiptTab.tsx:508:  const [remark, setRemark] = useState(lot.overrideRemark ?? '');
src/modules/rm/ui/ReceiptTab.tsx:509:  const [dn, setDn] = useState(lot.debitNoteNo ?? '');
src/modules/rm/ui/ReceiptTab.tsx:512:  const shortLot = lot.lengthStatus === 'SHORT';
src/modules/rm/ui/ReceiptTab.tsx:513:  const overriding = decision !== 'AUTO' && decision !== lot.decision;
src/modules/rm/ui/ReceiptTab.tsx:515:    <Modal title={`Lot: ${lot.sectionLabel ?? lot.sectionKey} · ${lot.measuredLengthMm}/${lot.orderedLengthMm} mm · ${lot.nos} nos`} onClose={onClose}>
src/modules/rm/ui/ReceiptTab.tsx:521:          const r = await updateLotAction(lot.id, { decision, remark, debitNoteNo: dn });
src/modules/rm/ui/ReceiptTab.tsx:528:          Auto decision: <strong>{lot.autoDecision ? DECISION_LABELS[lot.autoDecision] : 'pending'}</strong>. {lot.decisionReason}
src/modules/rm/ui/ReceiptTab.tsx:532:            <label className={labelCls} htmlFor="lot-dec">Decision (whole lot)</label>
src/modules/rm/ui/ReceiptTab.tsx:533:            <select id="lot-dec" className={fieldCls} value={decision} onChange={(e) => setDecision(e.target.value)}>
src/modules/rm/ui/ReceiptTab.tsx:536:                <option key={d} value={d} disabled={shortLot && d === 'ACCEPTED'}>
src/modules/rm/ui/ReceiptTab.tsx:538:                  {shortLot && d === 'ACCEPTED' ? ' (not allowed: short)' : ''}
src/modules/rm/ui/ReceiptTab.tsx:546:            <label className={labelCls} htmlFor="lot-rm">Override remark (goes to the Audit Log)</label>
src/modules/rm/ui/ReceiptTab.tsx:547:            <input id="lot-rm" maxLength={1000} required={overriding} className={fieldCls} value={remark} onChange={(e) => setRemark(e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:550:        {(lot.decision === 'ACCEPTED_REPLANNED' || lot.decision === 'DEBIT_NOTE' || decision === 'ACCEPTED_REPLANNED') && (
src/modules/rm/ui/ReceiptTab.tsx:552:            <label className={labelCls} htmlFor="lot-dn">Debit note no{lot.debitKg ? ` (${lot.debitKg} kg${lot.debitAmount !== null ? `, Rs ${lot.debitAmount}` : '
src/modules/rm/ui/ReceiptTab.tsx:553:            <input id="lot-dn" maxLength={100} className={fieldCls} value={dn} onChange={(e) => setDn(e.target.value)} />
src/modules/rm/ui/ReceiptTab.tsx:556:        {!isAdmin && <p className="text-xs text-slate-500">Only an Admin can override the lot decision.</p>}
src/modules/rm/ui/ReceiptTables.tsx:7:import { DECISION_LABELS, LENGTH_STATUS_LABELS, type CuttingPlanView, type ReceiptLotView, type ReceiptView } from '../columns';
src/modules/rm/ui/ReceiptTables.tsx:18:type LotRow = ReceiptLotView & { receipt: ReceiptView };
src/modules/rm/ui/ReceiptTables.tsx:19:const lotKg = (l: LotRow, kgm: Record<string, number>) => l.wtKg ?? (l.measuredLengthMm / 1000) * l.nos * (kgm[l.sectionKey] ?? 0);
src/modules/rm/ui/ReceiptTables.tsx:21:/** Every lot of every receipt: sort / filter / totals / Excel, matched against the supplier order. */
src/modules/rm/ui/ReceiptTables.tsx:34:  onEdit: (l: ReceiptLotView) => void;
src/modules/rm/ui/ReceiptTables.tsx:39:  const rows: LotRow[] = receipts.flatMap((r) => r.lots.map((l) => ({ ...l, receipt: r })));
src/modules/rm/ui/ReceiptTables.tsx:40:  // Entry delete with Admin approval (Puja 07-12-2026): Request delete / Delete (Admin) per lot.
src/modules/rm/ui/ReceiptTables.tsx:42:  const cols: FtCol<LotRow>[] = [
src/modules/rm/ui/ReceiptTables.tsx:59:    { key: 'mt', label: 'MT (standard)', value: (l) => lotKg(l, kgm) / 1000, align: 'right', total: true, decimals: 3 },
src/modules/rm/ui/ReceiptTables.tsx:68:        const std = lotKg(l, kgm);
src/modules/rm/ui/ReceiptTables.tsx:70:        return <span title="Typed weighbridge figure – not used as the lot kg">{fmtNum(l.weighedKg, 0)}{std > 0 ? <span className="text-slate-500"> ({d >= 0 ? 
src/modules/rm/ui/ReceiptTables.tsx:110:          {canRealloc && l.decision !== 'REJECTED' && l.decision !== 'DELETED' && <ReallocateButton lotId={l.id} label={`${l.receipt.receiptNo} · ${l.sectionLa
src/modules/rm/ui/ReceiptTables.tsx:152:  const toggles: FtToggle<LotRow>[] = [
src/modules/rm/ui/ReceiptTables.tsx:156:  return <FilterTable rows={rows} cols={cols} toggles={toggles} rowKey={(l) => l.id} fileName="rm-receipt-lots" empty="No RM received yet." />;
src/modules/satya/server/access.ts:169:  rm_receipt_lots: 'Material received (lot)',
src/modules/satya/server/facts.ts:12:// dispatches, accepted RM lots and store stock reserved to the order.
src/modules/satya/server/facts.ts:27:  /** Accepted RM lots of the order (kg) and their weighted invoice rate (Rs/kg, null = not known). */
src/modules/satya/server/facts.ts:50:  const [bom, made, routes, stage, galv, post, offered, disp, lots, reserved, codes] = await Promise.all([
src/modules/satya/server/facts.ts:85:      FROM rm_receipt_lots l JOIN rm_receipts r ON r.id = l.receipt_id LEFT JOIN section_master s ON s.section_key = l.section_key
src/modules/satya/server/facts.ts:115:  const lotsBy = new Map(lots.map((l) => [l.orderId, l]));
src/modules/satya/server/openStock.ts:11:import { nablOpenLots } from '@/modules/qa/server/service';
src/modules/satya/server/openStock.ts:37:  const nabl = await nablOpenLots(prisma, { stockIds: store.map((s) => s.id) }).catch(() => ({ stock: new Set<number>() }));
src/modules/satya/server/physicalStock.ts:49:    prisma.stockLotGrade.findMany({ where: { lotType: 'STORE', lotId: { in: stock.map((s) => s.id) } }, select: { lotId: true, physicalVerificationPending:
src/modules/satya/server/physicalStock.ts:52:  const verified = new Set(grades.filter((g) => !g.physicalVerificationPending).map((g) => g.lotId));
src/modules/satya/server/physicalStock.ts:84:    await tx.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'STORE', lotId: stockId } }, create: { lotType: 'STORE', lotId: stockId, ...data }, 
src/modules/satya/server/physicalStock.ts:234: * logged "N bar(s) used by card <no> for <PO>". Bars from a new RM receipt are followed on the RM lot, not here.
src/modules/satya/server/qc.ts:4:import { gradeLot, type Grade } from '@/lib/stores/trace';
src/modules/satya/server/qc.ts:9:// tests across the live orders, read from the existing QA registers (sampling status per check line and lot,
src/modules/satya/server/qc.ts:10:// TO BE ARRANGED flags, NCRs, hold point 4.1, inspection notices) and the RM lots with their mill TC heats.
src/modules/satya/server/qc.ts:24:export interface QcLotRow {
src/modules/satya/server/qc.ts:28:  lot: string;
src/modules/satya/server/qc.ts:41:  lots: QcLotRow[];
src/modules/satya/server/qc.ts:46:    flags: { orderId: number; poNumber: string; lot: string; label: string; detail: string | null }[];
src/modules/satya/server/qc.ts:66:  const lots: QcLotRow[] = [];
src/modules/satya/server/qc.ts:70:  if (!ids.length) return { tiles: { checksDue: 0, checksDone: 0, ncrsOpen: 0, flags: 0, awaiting41: 0, readyOffer: 0, readyOfferKg: 0 }, summary, lots, flaggedOrders
src/modules/satya/server/qc.ts:75:    prisma.qaNcr.findMany({ where: { orderId: { in: ids }, status: 'OPEN' }, orderBy: { raisedDate: 'asc' }, select: { id: true, ncrNo: true, orderId: true, lotType: 
src/modules/satya/server/qc.ts:80:      select: { heatNo: true, grade: true, chem: true, mech: true, clear: true, lotId: true, flags: true, tc: { select: { mill: true, status: true, receiptId: true } 
src/modules/satya/server/qc.ts:82:    prisma.stockLotGrade.findMany({ where: { lotType: 'RECEIPT' }, select: { lotId: true, manualGrade: true } }),
src/modules/satya/server/qc.ts:84:  const manualGrade = new Map(grades.map((g) => [g.lotId, g.manualGrade]));
src/modules/satya/server/qc.ts:86:  // Sequential per order (each reads its lots, records and check lines) – keeps the DB load flat.
src/modules/satya/server/qc.ts:91:    for (const x of f.flags) detail.flags.push({ orderId: o.id, poNumber: o.poNumber, lot: x.lotLabel, label: x.label, detail: x.detail ?? null });
src/modules/satya/server/qc.ts:93:      const lotNcr = ncrs.filter((n) => n.orderId === o.id && n.lotType === s.lotType && n.lotId === s.lotId).length;
src/modules/satya/server/qc.ts:94:      const lotFlags = f.flags.filter((x) => x.lotType === s.lotType && x.lotId === s.lotId).length;
src/modules/satya/server/qc.ts:96:        key: `${o.id}-${s.code}-${s.lotType}-${s.lotId}`,
src/modules/satya/server/qc.ts:99:        item: s.lotLabel,
src/modules/satya/server/qc.ts:105:        flags: lotFlags,
src/modules/satya/server/qc.ts:108:    // Incoming weight per RM lot: actual kg/m (weighed at the purchase entry) vs the section standard (user 05-12-2026).
src/modules/satya/server/qc.ts:109:    const wl = f.lots.rmLots.length
src/modules/satya/server/qc.ts:110:      ? await prisma.rmReceiptLot.findMany({ where: { id: { in: f.lots.rmLots.map((x) => x.id) } }, select: { id: true, sectionKey: true, nos: true, measuredLengthMm
src/modules/satya/server/qc.ts:113:    const weightOf = (lotId: number) => {
src/modules/satya/server/qc.ts:114:      const w = wl.find((x) => x.id === lotId);
src/modules/satya/server/qc.ts:123:    for (const l of f.lots.rmLots) {
src/modules/satya/server/qc.ts:124:      const h = heats.find((x) => x.lotId === l.id) ?? (l.heatNo ? heats.find((x) => x.heatNo.replace(/\s+/g, '').toUpperCase() === l.heatNo!.replace(/\s+/g, '').toU
src/modules/satya/server/qc.ts:125:      const hasNabl = f.records.some((r) => r.lotType === 'RM_LOT' && r.lotId === l.id && /NABL/i.test(r.form));
src/modules/satya/server/qc.ts:126:      const auto = gradeLot({ hasPurchaseRef: true, hasTc: l.hasTc || !!h, heatsClear: !!h?.clear, physicallyVerified: true }).grade;
src/modules/satya/server/qc.ts:127:      const lotFlags = f.flags.filter((x) => x.lotType === 'RM_LOT' && x.lotId === l.id);
src/modules/satya/server/qc.ts:128:      lots.push({
src/modules/satya/server/qc.ts:132:        lot: l.label,
src/modules/satya/server/qc.ts:139:        status: lotFlags.length ? `TO BE ARRANGED: ${lotFlags.map((x) => x.label).join(', ')}` : h ? (h.clear ? 'Clear' : 'Heat flag (internal)') : 'TC pending',
src/modules/satya/server/qc.ts:162:    lots,
src/modules/satya/server/stockCheck.ts:7:import { galvOverview } from '@/modules/registers/server/galvLots';
src/modules/satya/server/stockCheck.ts:24:  const [store, lots, cut, kgRows, grades, pend, label, orders, fromRow] = await Promise.all([
src/modules/satya/server/stockCheck.ts:26:    prisma.rmReceiptLot.findMany({
src/modules/satya/server/stockCheck.ts:32:    prisma.stockLotGrade.findMany({ where: { lotType: { in: ['STORE', 'RECEIPT_LOT'] } }, select: { lotType: true, lotId: true, physicalVerificationPending: t
src/modules/satya/server/stockCheck.ts:43:  const grade = new Map(grades.map((g) => [`${g.lotType}:${g.lotId}`, g]));
src/modules/satya/server/stockCheck.ts:54:  // Received lots: bars still uncut = lot nos − bars pulled by the cutting cards of that lot.
src/modules/satya/server/stockCheck.ts:55:  const pulled = await prisma.productionJob.groupBy({ by: ['sourceId'], where: { sourceType: 'RECEIPT', sourceId: { in: lots.map((l) => l.id) } }, _sum: { bar
src/modules/satya/server/stockCheck.ts:57:  for (const l of lots) {
src/modules/satya/server/stockCheck.ts:72:  // At parties: galvanisers' black due (lots / challans) + outside job workers OUT − IN.
src/modules/satya/server/stockCheck.ts:79:    rows.push({ group: 'AT_PARTY', key: `PARTY:G:${b.party}`, section: 'Black steel for galvanising', lengthMm: null, pcs: 0, kg: Math.round(b.blackDueKg), on
src/modules/satya/server/stockCheck.ts:110: * order). Received lots: equal = verified; short = stays in the gap "short N pcs – Head Office to decide" (supplier
src/modules/satya/server/stockCheck.ts:126:    await prisma.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'RECEIPT_LOT', lotId: id } }, create: { lotType: 'RECEIPT_LOT', lotId: id, ...data
src/modules/satya/server/stockCheck.ts:127:    await prisma.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: id, fieldName: 'physical count', oldValue: `book ${row.pcs} (uncut)`, newVa
src/modules/satya/server/summary.ts:124:    // ---- uncut assigned (estimate: accepted lots + reserved stock - cut)
src/modules/satya/server/summary.ts:128:      rows.push({ key: `UNCUT_ASSIGNED|${o.orderId}`, group: 'UNCUT_ASSIGNED', orderId: o.orderId, poNumber: o.poNumber, party: o.party, markNo: null, partCode:
src/modules/satya/ui/ProductionStagesPage.tsx:575:            empty={`Nothing ready for ${def.label.toLowerCase()}${stage === 'GALVANISING' ? ' (only lots cleared at hold point 4.1)' : ''}.`}
src/modules/satya/ui/QcPage.tsx:22: * flags, lots awaiting 4.1, ready for inspection offer), order / item-wise summary of checks and internal tests,
src/modules/satya/ui/QcPage.tsx:23: * RM lots with TC route and grade, prints (ITR, client ITC, F-13), actions; below, the order's compliance view
src/modules/satya/ui/QcPage.tsx:24: * (flags lot-wise, hold points 4.1 / 7.1, fab-lot release, records) and the NCR register (F-10).
src/modules/satya/ui/QcPage.tsx:64:            { key: 'awaiting41', label: 'Lots awaiting 4.1 release', count: t.awaiting41, countLabel: 'order(s)', tone: t.awaiting41 ? 'due' : 'ok', sub: 'Release on
src/modules/satya/ui/QcPage.tsx:129:      <Card title="RM lots – TC route and grade">
src/modules/satya/ui/QcPage.tsx:131:          exportName={`qc-rm-lots${order ? `-${order.poNumber}` : ''}`}
src/modules/satya/ui/QcPage.tsx:132:          searchPlaceholder="Search lot, heat, status"
src/modules/satya/ui/QcPage.tsx:133:          empty="No RM lot received against these orders."
src/modules/satya/ui/QcPage.tsx:136:            { key: 'lot', label: 'RM lot/heat', filter: false },
src/modules/satya/ui/QcPage.tsx:143:          rows={overview.lots.map((l) => ({
src/modules/satya/ui/QcPage.tsx:145:            values: { order: l.poNumber, lot: `${l.lot}${l.heatNo ? ` · heat ${l.heatNo}` : ''}`, route: l.tcRoute, grade: l.grade, chem: l.chemical, mech: l.mecha
src/modules/satya/ui/QcPage.tsx:157:        <Link className="text-blue-700 underline" href="/factory/galvanising">Galvanising lots</Link>
src/modules/satya/ui/SummaryPage.tsx:24:  sub: money && node.avgRsPerKg !== null ? `wtd avg Rs ${node.avgRsPerKg}/kg (lot purchase rate)` : undefined,
src/modules/scheduler/server/jobs.ts:46:    return (await import('@/modules/qa/server/labLots')).readPendingTcs(u);
src/modules/sections/server/keys.ts:36:  ['RM receipt', 'rm_receipt_lots', 'section_label', 'section_key'],
src/modules/sections/server/keys.ts:41: * "Section not mapped" (Puja 06-12-2026, point 2): texts of BOM lines, indent lines, receipt lots and store stock whose
src/modules/stores/server/entryDelete.ts:33://  - RM inward lot: decision DELETED, bars / kg 0 (allocations and cutting jobs rebuilt);
src/modules/stores/server/entryDelete.ts:112:    const l = await prisma.rmReceiptLot.findUnique({ where: { id }, include: { receipt: { select: { receiptNo: true, receiptDate: true, supplier: true, ord
src/modules/stores/server/entryDelete.ts:113:    if (!l) throw new UserError('RM lot not found.');
src/modules/stores/server/entryDelete.ts:183:    const l = await prisma.rmReceiptLot.findUnique({ where: { id }, select: { decision: true } });
src/modules/stores/server/entryDelete.ts:184:    if (!l) throw new UserError('RM lot not found.');
src/modules/stores/server/entryDelete.ts:187:      otherPendingRequests('rm_receipt_lots', id),
src/modules/stores/server/entryDelete.ts:190:        WHERE a.active AND a.basis = 'MANUAL' AND a.lot_id = ${id}`).catch(() => [] as { po: string | null; bars: number }[]),
src/modules/stores/server/entryDelete.ts:240:  if (kind === 'RM_LOT') return new Map((await prisma.rmReceiptLot.findMany({ where: { id: { in: ids } }, select: { id: true, receipt: { select: { createdB
src/modules/stores/server/entryDelete.ts:257:  if (kind === 'RM_LOT') for (const l of await prisma.rmReceiptLot.findMany({ where: { id: { in: ids }, decision: 'DELETED' }, select: { id: true } })) del
src/modules/stores/server/entryDelete.ts:341:        await tx.$queryRaw(sql`SELECT id FROM rm_receipt_lots WHERE id = ${id} FOR UPDATE`);
src/modules/stores/server/entryDelete.ts:342:        await tx.rmReceiptLot.update({ where: { id }, data: { decision: 'DELETED', nos: 0, wtKg: 0, decisionReason: tag.slice(0, 2000), overrideByName: adm
src/modules/stores/server/entryDelete.ts:383:    const { allocateLots } = await import('@/modules/rm/server/lotAllocations');
src/modules/stores/server/entryDelete.ts:384:    await allocateLots([id], { id: admin.id, name: admin.name, username: admin.username, role: admin.role }).catch(() => null);
src/modules/stores/server/galv.ts:123:      else zincIssueId = (await tx.zincIssue.create({ data: { issueDate: c.challanDate, partyId: c.vendorId, kg: zincSent, outChallanId: id, lotRef: c.challanNo, 
src/modules/stores/server/galv.ts:166:    // Hold point 4.1 (template FAC-01 "Out = lot from items cleared at 4.1"): checked when OUT items are typed.
src/modules/stores/server/galv.ts:208:  const data = { lotPcs: d.recvPcs, sampleSize: need, minDftUm: d.minDft, readings: readings as unknown as object, result: r.result, meanDftUm: r.meanDft, remarks
src/modules/stores/server/galvDrill.ts:6:import { addLotLink } from '@/modules/registers/server/galvLots';
src/modules/stores/server/galvDrill.ts:7:import { ensureGalvLotNos } from '@/modules/tmpl/server/galv';
src/modules/stores/server/galvDrill.ts:13:// Read side + one post that goes through the existing receive (addChallanItems) and lot link (addLotLink).
src/modules/stores/server/galvDrill.ts:15:export interface DrillLot {
src/modules/stores/server/galvDrill.ts:17:  lotNo: string | null;
src/modules/stores/server/galvDrill.ts:24:  /** IN challans of the same galvaniser on / after the lot date (newest first) */
src/modules/stores/server/galvDrill.ts:28:/** Step 1: open lots (OUT challans with pieces still at the galvaniser) and their galvaniser's IN challans. */
src/modules/stores/server/galvDrill.ts:29:export async function drillLots(q = ''): Promise<DrillLot[]> {
src/modules/stores/server/galvDrill.ts:30:  await ensureGalvLotNos();
src/modules/stores/server/galvDrill.ts:41:  const [lots, links] = await Promise.all([
src/modules/stores/server/galvDrill.ts:42:    prisma.galvLotNo.findMany({ where: { challanId: { in: outs.map((o) => o.id) } } }),
src/modules/stores/server/galvDrill.ts:45:  const lotOf = new Map(lots.map((l) => [l.challanId, l.lotNo]));
src/modules/stores/server/galvDrill.ts:64:    lotNo: lotOf.get(o.id) ?? null,
src/modules/stores/server/galvDrill.ts:78:  lot: { outId: number; lotNo: string | null; challanNo: string; date: string; galvaniser: string | null; poNumber: string; contractZincPct: number | null };
src/modules/stores/server/galvDrill.ts:92:  if (!out || out.direction !== 'OUT') throw new UserError('Lot (OUT challan) not found.');
src/modules/stores/server/galvDrill.ts:94:  if (out.vendorId !== null && inn.vendorId !== null && out.vendorId !== inn.vendorId) throw new UserError('The IN challan is from a different galvaniser than
src/modules/stores/server/galvDrill.ts:99:  const [ts, ss, norms, lot, link] = await Promise.all([
src/modules/stores/server/galvDrill.ts:103:    prisma.galvLotNo.findUnique({ where: { challanId: outId } }),
src/modules/stores/server/galvDrill.ts:107:    lot: { outId, lotNo: lot?.lotNo ?? null, challanNo: out.challanNo, date: ymd(out.challanDate)!, galvaniser: out.jobWorker, poNumber: out.order.poNumber, 
src/modules/stores/server/galvDrill.ts:121: * check, mixed flag, edit_log) with the weighed galv kg split pro rata, then the existing lot link (addLotLink –
src/modules/stores/server/galvDrill.ts:122: * black returned / galv kg, so the lot balance, pick-up and bill-match shortage use it) unless this IN challan is
src/modules/stores/server/galvDrill.ts:123: * already linked to the lot. Reject: nothing is received (pieces stay at the galvaniser), the decision is logged.
src/modules/stores/server/galvDrill.ts:129:  if (!Number.isInteger(outId) || !Number.isInteger(inId)) throw new UserError('Pick the lot and the IN challan.');
src/modules/stores/server/galvDrill.ts:138:  const w = weighCheck({ alloc, items: d.items, galvKg, contractZincPct: d.lot.contractZincPct, norms: d.norms, date: d.inn.date, fallbackPct: d.settings.fal
src/modules/stores/server/galvDrill.ts:143:  const logged = { lot: d.lot.lotNo ?? d.lot.challanNo, inChallan: d.inn.challanNo, decision, reason, receivedPcs, lotBalancePcs, alloc, weigh: { blackKg: w.
src/modules/stores/server/galvDrill.ts:153:  if (d.linked) linkNote = 'IN challan already linked to this lot – adjust the link on the lots page if the kg changed.';
src/modules/stores/server/galvDrill.ts:154:  else if (w.blackKg === null) linkNote = 'No black kg on the OUT items – link the lot on the lots page.';
src/modules/stores/server/galvDrill.ts:160:      linkNote = `Pieces received; lot link not saved – ${e instanceof Error ? e.message : 'error'}`;
src/modules/stores/server/inward.ts:45:  const recd = await prisma.rmReceiptLot.groupBy({ by: ['indentLineId'], where: { indentLineId: { in: lines.map((l) => l.id) } }, _sum: { nos: true } });
src/modules/stores/server/inward.ts:138:    const recd = await prisma.rmReceiptLot.groupBy({ by: ['indentLineId'], where: { indentLineId: { in: issued.map((l) => l.id) } }, _sum: { nos: true } });
src/modules/stores/server/inward.ts:224: * Nothing is rejected here: auto "reject" lots become "Proposed reject – Puja decides".
src/modules/stores/server/inward.ts:249:          lots: rs.map(({ line, row }) => ({ section: line.sectionKey, orderedLengthMm: line.barLengthMm, measuredLengthMm: row.measuredLengthMm, nos: row.nos, 
src/modules/stores/server/inward.ts:294:/** Every lot the auto-mapping rejected becomes a review for Puja (the factory does not reject). */
src/modules/stores/server/inward.ts:296:  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId, decision: 'REJECTED' }, select: { id: true, decision: true, decisionReason: true } });
src/modules/stores/server/inward.ts:297:  for (const l of lots) {
src/modules/stores/server/inward.ts:298:    await prisma.rmLotReview.upsert({ where: { lotId: l.id }, create: { lotId: l.id, proposed: 'REJECT', proposedReason: l.decisionReason }, update: {} });
src/modules/stores/server/inward.ts:304:  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, include: { lots: true, indent: { select: { indentNo: true } } } });
src/modules/stores/server/inward.ts:308:  const [wtLimit, kgm] = await Promise.all([receiptWtLimitPct(), kgPerMOf(r.lots.map((l) => l.sectionKey))]);
src/modules/stores/server/inward.ts:310:  const lineIds = r.lots.map((l) => l.indentLineId).filter((x): x is number => !!x);
src/modules/stores/server/inward.ts:323:      lines: r.lots.map((l) => {
src/modules/stores/server/inward.ts:331:  const kinds = vendorMessagesFor(r.lots, tol);
src/modules/stores/server/inward.ts:348:  const rs = await prisma.rmReceipt.findMany({ orderBy: { id: 'desc' }, take: limit, include: { lots: { select: { id: true, sectionKey: true, sectionLabel: true
src/modules/stores/server/inward.ts:355:    prisma.rmLotReview.findMany({ where: { lotId: { in: rs.flatMap((r) => r.lots.map((l) => l.id)) } } }),
src/modules/stores/server/inward.ts:357:  const rv = new Map(reviews.map((x) => [x.lotId, x]));
src/modules/stores/server/inward.ts:358:  const edits = await import('@/modules/rm/server/receipts').then((x) => x.lastLotEdits(rs.flatMap((r) => r.lots.map((l) => l.id)))).catch(() => new Map());
src/modules/stores/server/inward.ts:366:    lots: r.lots.map((l) => ({ ...l, state: factoryLotState(l.decision, rv.get(l.id) ?? null), lastEdit: (edits.get(l.id) ?? null) as { at: Date; by: string | n
src/modules/stores/server/inward.ts:378:  const lots = await prisma.rmReceiptLot.findMany({ where: { id: { in: rv.map((r) => r.lotId) } }, include: { receipt: { select: { receiptNo: true, supplier: tr
src/modules/stores/server/inward.ts:379:  const lm = new Map(lots.map((l) => [l.id, l]));
src/modules/stores/server/inward.ts:380:  return rv.map((r) => ({ ...r, lot: lm.get(r.lotId) ?? null }));
src/modules/stores/server/inward.ts:383:/** Puja (Admin): ACCEPT or REJECT the whole lot. The lot decision changes with an override remark (audited). */
src/modules/stores/server/inward.ts:384:export async function decideLotReview(lotId: number, decision: 'ACCEPT' | 'REJECT', remark: string | null, user: AuthUser) {
src/modules/stores/server/inward.ts:385:  if (decision === 'ACCEPT' && !remark) throw new UserError('Give a remark for accepting a lot the auto-mapping would reject.');
src/modules/stores/server/inward.ts:387:    const lot = await tx.rmReceiptLot.findUnique({ where: { id: lotId } });
src/modules/stores/server/inward.ts:388:    if (!lot) throw new UserError('Lot not found.');
src/modules/stores/server/inward.ts:389:    const rv = await tx.rmLotReview.upsert({ where: { lotId }, create: { lotId, proposed: 'REJECT' }, update: {} });
src/modules/stores/server/inward.ts:392:    if (lot.decision !== newDecision) {
src/modules/stores/server/inward.ts:393:      await tx.rmReceiptLot.update({ where: { id: lotId }, data: { decision: newDecision, overrideRemark: remark ?? 'Puja: reject confirmed', overrideByName: us
src/modules/stores/server/inward.ts:394:      await audit(tx, user, 'rm_receipt_lots', lotId, 'decision', lot.decision, newDecision);
src/modules/stores/server/inward.ts:397:    return { orderId: (await tx.rmReceipt.findUnique({ where: { id: lot.receiptId }, select: { orderId: true } }))!.orderId };
src/modules/stores/server/inward.ts:404:  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, include: { lots: { select: { sectionKey: true } } } });
src/modules/stores/server/inward.ts:406:  const types = (await prisma.sectionMaster.findMany({ where: { sectionKey: { in: r.lots.map((l) => l.sectionKey) } }, select: { sectionType: true } })).map((s)
src/modules/stores/server/inward.ts:467:    // Heats typed in one box; the lot's heat nos are linked by equal heat no.
src/modules/stores/server/inward.ts:472:      for (const h of prevHeats) await tx.rmTcHeat.create({ data: { tcId: doc.id, heatNo: h.heatNo, grade: h.grade, sectionLabel: h.sectionLabel, qtyKg: h.qtyKg
src/modules/stores/server/inward.ts:474:      const lots = await tx.rmReceiptLot.findMany({ where: { receiptId }, select: { id: true, heatNo: true } });
src/modules/stores/server/inward.ts:475:      for (const hn of typed) await tx.rmTcHeat.create({ data: { tcId: doc.id, heatNo: hn, grade: header.grade, lotId: lots.find((l) => (l.heatNo ?? '').toUpper
src/modules/stores/server/inward.ts:509:  const lotId = Number(input.lotId) || h.lotId;
src/modules/stores/server/inward.ts:511:    await tx.rmTcHeat.update({ where: { id: heatId }, data: { grade: heat.grade, chem, mech, flags: flags as unknown as Prisma.InputJsonValue, clear, lotId, sec
src/modules/stores/server/inward.ts:558:  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: d.receiptId }, select: { id: true, heatNo: true } });
src/modules/stores/server/inward.ts:568:      const data = { grade: h.grade ?? null, sectionLabel: h.section ?? null, chem, mech, flags: flags as unknown as Prisma.InputJsonValue, clear: heatClear(fla
src/modules/stores/server/inward.ts:574:  // Template FAC-02: the heat nos read from the TC go back into the inward lots that have none.
src/modules/stores/server/inward.ts:587:    include: { order: { select: { id: true, poNumber: true } }, lots: { select: { id: true, sectionLabel: true, sectionKey: true, heatNo: true, nos: true, measu
src/modules/stores/server/inward.ts:593:/** Client internal TC per order: allowed only when every heat of its lots is clear (and every lot has a heat). */
src/modules/stores/server/inward.ts:595:  const lots = await prisma.rmReceiptLot.findMany({ where: { receipt: { orderId }, decision: { not: 'REJECTED' } }, select: { id: true, heatNo: true } });
src/modules/stores/server/inward.ts:596:  const heats = await prisma.rmTcHeat.findMany({ where: { tc: { active: true, status: { in: ['APPROVED', 'AUTO_APPROVED_CLERICAL', 'PENDING_REVIEW'] }, receiptI
src/modules/stores/server/inward.ts:597:  const covered = new Set(heats.map((h) => h.lotId).filter(Boolean));
src/modules/stores/server/inward.ts:599:  const without = lots.filter((l) => !covered.has(l.id) && !(l.heatNo && heatNos.has(l.heatNo.toUpperCase().replace(/\s+/g, '')))).length;
src/modules/stores/server/inward.ts:600:  return { ...itcAllowed(heats, without), heats: heats.length, lots: lots.length };
src/modules/stores/server/inward.ts:617:    prisma.$queryRaw<{ orderId: number; d: Date | null }[]>(Prisma.sql`SELECT order_id AS "orderId", min(mc_date) AS d FROM register_planning_lots WHERE order_i
src/modules/stores/server/inward.ts:655: * note; out-of-tolerance lots = "Proposed reject – Puja decides"). No TC = NABL test to be arranged (not blocked).
src/modules/stores/server/inward.ts:704:    const d = await prisma.$queryRaw<{ id: number; receipt_no: string }[]>(Prisma.sql`SELECT r.id, r.receipt_no FROM rm_receipts r JOIN rm_receipt_lots l ON l.r
src/modules/stores/server/inward.ts:735:  const rs = await prisma.rmReceipt.findMany({ where: { id: { in: rows.map((r) => r.receiptId) } }, select: { id: true, receiptNo: true, receiptDate: true, supp
src/modules/stores/server/inward.ts:736:  return rs.sort((a, b) => b.id - a.id).map((r) => ({ id: r.id, receiptNo: r.receiptNo, date: ymd(r.receiptDate), supplier: r.supplier, lots: r.lots.map((l) => 
src/modules/stores/server/inward.ts:739:/** Receipt log (user 05-12-2026): one row per received lot with the same columns as the production log. */
src/modules/stores/server/inward.ts:741:  const lots = await prisma.rmReceiptLot.findMany({
src/modules/stores/server/inward.ts:746:  const lines = await prisma.rmIndentLine.findMany({ where: { id: { in: lots.map((l) => l.indentLineId).filter((x): x is number => !!x) } }, select: { id: true,
src/modules/stores/server/inward.ts:748:  return lots.map((l) => {
src/modules/stores/server/receiptImport.ts:69:  const head = ['Row in file', 'Status', 'Problems', 'Item', 'Qty', 'UOM', 'Date', 'Type', 'Vendor', 'Invoice', 'Rate', 'Size', 'Grade', 'Lot / heat', 'PO
src/modules/stores/server/receiptImport.ts:74:    ...rows.map((r) => [r.row, r.status, r.problems.join('; '), r.itemName, r.qty, r.uom, r.finalDate, r.finalKind, r.vendorName, r.invoiceNo, r.rate, r.f
src/modules/stores/server/receiptImport.ts:90:  const head = ['Item', 'Qty', 'UOM', 'Date', 'Type', 'Vendor', 'Invoice no', 'Size', 'Grade', 'Lot / heat', 'PO', 'Remarks'];
src/modules/stores/server/receiptImport.ts:141:          lotNo: r.lotNo?.slice(0, 40) ?? null,
src/modules/stores/server/storesMaster.ts:80:/** Receipt into stores: purchase or fasteners inward (size / grade / lot / TC). */
src/modules/stores/server/storesMaster.ts:97:    lotNo: str(input.lotNo, 40),
src/modules/stores/server/tallyIncoming.ts:101:      select: { id: true, receiptNo: true, supplier: true, invoiceNo: true, receiptDate: true, millTcKey: true, lots: { select: { sectionKey: true } } },
src/modules/stores/server/tallyIncoming.ts:114:    sectionKeys: [...new Set(r.lots.map((l) => l.sectionKey))],
src/modules/stores/server/trace.ts:5:import { gradeLot, matchPurchaseRefs, stockTakeSummary, type Grade } from '@/lib/stores/trace';
src/modules/stores/server/trace.ts:12:  const grades = await prisma.stockLotGrade.findMany({ where: { lotType: 'STORE', lotId: { in: stock.map((s) => s.id) } } });
src/modules/stores/server/trace.ts:13:  const gm = new Map(grades.map((g) => [g.lotId, g]));
src/modules/stores/server/trace.ts:21:    const auto = gradeLot({ hasPurchaseRef: !!ref, hasTc: false, heatsClear: false, physicallyVerified: g ? !g.physicalVerificationPending : false });
src/modules/stores/server/trace.ts:28:export async function setStockGrade(lotId: number, input: Record<string, unknown>, user: AuthUser) {
src/modules/stores/server/trace.ts:35:    const prev = await tx.stockLotGrade.findUnique({ where: { lotType_lotId: { lotType: 'STORE', lotId } } });
src/modules/stores/server/trace.ts:36:    await tx.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'STORE', lotId } }, create: { lotType: 'STORE', lotId, ...data }, update: data });
src/modules/stores/server/trace.ts:37:    await audit(tx, user, 'stock_lot_grades', lotId, 'grade', prev, data);
src/modules/stores/server/trace.ts:137:        await tx.stockLotGrade.upsert({ where: { lotType_lotId: { lotType: 'STORE', lotId: l.refId } }, create: { lotType: 'STORE', lotId: l.refId, physicalVerif
src/modules/stores/server/zincNorms.ts:11:// and OUT lots show "Zinc norm not approved".
src/modules/stores/server/zincNorms.ts:111:export interface LotZinc extends ZincCalc {
src/modules/stores/server/zincNorms.ts:117:  /** Zinc lying with this galvaniser, unadjusted (issued − required on its lots), before / incl. this lot. */
src/modules/stores/server/zincNorms.ts:130:/** Zinc to send on an OUT lot: the kept snapshot, else computed from the approved slabs on the dispatch date. */
src/modules/stores/server/zincNorms.ts:131:export async function lotZinc(challanId: number): Promise<LotZinc | null> {
src/modules/stores/server/zincNorms.ts:140:    import('@/modules/registers/server/galvLots').then((m) => m.galvOverview(false)).catch(() => null),
src/modules/stores/server/zincNorms.ts:152:/** Keep the norm version on the lot and flag zinc short / excess beyond the tolerance to Admin (Flags to Puja). */
src/modules/stores/server/zincNorms.ts:154:  const z = await lotZinc(challanId);
src/modules/stores/server/zincNorms.ts:169:/** IN challan review (user 04-12-2026): per linked OUT lot – zinc sent vs actual pick-up vs the norm, per galvaniser. */
src/modules/stores/server/zincNorms.ts:179:    const z = await lotZinc(l.outChallanId).catch(() => null);
src/modules/stores/server/zincStock.ts:9:// required on its lots, from the galvanising overview).
src/modules/stores/server/zincStock.ts:23:    import('@/modules/registers/server/galvLots').then((m) => m.galvOverview(false)).catch(() => null),
src/modules/stores/ui/GalvReceiveDrill.tsx:29:    () => weighCheck({ alloc, items: data.items, galvKg: galv !== null && Number.isFinite(galv) ? galv : null, contractZincPct: data.lot.contractZincPct, 
src/modules/stores/ui/GalvReceiveDrill.tsx:51:    const r = await postDrillReceiveAction({ outId: data.lot.outId, inId: data.inn.id, typed, galvKg: w.galvKg, decision, reason });
src/modules/stores/ui/GalvReceiveDrill.tsx:60:          : `${d.receivedPcs} pcs received${d.shortPcs ? `, ${d.shortPcs} pcs short (stays as balance on the lot)` : ''}.${d.linked ? ' Lot link saved.' :
src/modules/stores/ui/GalvReceiveDrill.tsx:74:          <span className="rounded bg-blue-50 px-2 py-0.5 text-lg font-bold text-blue-900">{data.lot.lotNo ?? data.lot.challanNo}</span>
src/modules/stores/ui/GalvReceiveDrill.tsx:75:          <span className="text-sm text-slate-600">OUT {data.lot.challanNo} · {data.lot.date} · {data.lot.galvaniser ?? '–'} · {data.lot.poNumber}</s
src/modules/stores/ui/GalvReceiveDrill.tsx:77:        <div className="text-sm text-slate-600">IN challan <b>{data.inn.challanNo}</b> · {data.inn.date}{data.inn.galvKg !== null ? ` · ${kg(data.inn.ga
src/modules/stores/ui/GalvReceiveDrill.tsx:79:          {(['Lot', 'Pieces', 'Weigh', 'Decide'] as const).map((l, i) => (
src/modules/stores/ui/GalvReceiveDrill.tsx:135:          <p className="text-xs text-slate-500">Norm {w.normPct ?? '–'} % ({data.lot.contractZincPct !== null ? 'contract zinc % of the lot' : 'zinc no
src/modules/stores/ui/GalvReceiveDrill.tsx:155:          <p className="text-xs text-slate-500">Short: the rest stays as balance on the lot (piece short, lot shortage in bill match). Reject: nothing is
src/modules/tmpl/server/galv.ts:7:import { assignLotNos, itemsReleaseShort, ownTripsCheck, pickupBand, sumMarks, zincVsNorm } from '@/lib/tmpl/rules';
src/modules/tmpl/server/galv.ts:11: * FAC-01 partials (UI templates rev 1): lot no. G-nn (auto series), hold point 4.1 checked when OUT items
src/modules/tmpl/server/galv.ts:18:/** Give every OUT challan from the settings date on a G-nn lot no. (idempotent; safe to call on every view). */
src/modules/tmpl/server/galv.ts:19:export async function ensureGalvLotNos(byName = 'system'): Promise<number> {
src/modules/tmpl/server/galv.ts:21:  const from = new Date(`${s.galvLotFrom}T00:00:00Z`);
src/modules/tmpl/server/galv.ts:24:    prisma.galvLotNo.findMany({ select: { challanId: true, seq: true } }),
src/modules/tmpl/server/galv.ts:26:  const todo = assignLotNos(
src/modules/tmpl/server/galv.ts:30:    s.galvLotFrom,
src/modules/tmpl/server/galv.ts:35:      await tx.galvLotNo.createMany({ data: todo.map((t) => ({ challanId: t.challanId, seq: t.seq, lotNo: t.lotNo, createdByName: byName })), skipDuplicates: true })
src/modules/tmpl/server/galv.ts:36:      await tx.editLog.createMany({ data: todo.map((t) => ({ tableName: 'galv_lot_nos', recordId: t.challanId, fieldName: 'lot_no', oldValue: null, newValue: t.lotNo
src/modules/tmpl/server/galv.ts:45:/** challan id -> lot no. */
src/modules/tmpl/server/galv.ts:48:  const rows = await prisma.galvLotNo.findMany({ where: { challanId: { in: challanIds } } });
src/modules/tmpl/server/galv.ts:49:  return new Map(rows.map((r) => [r.challanId, r.lotNo]));
src/modules/tmpl/server/galv.ts:54: * (order-level release, else the fab-lot releases). Throws with the marks short. No QAP / no 4.1 checkpoint =
src/modules/tmpl/server/galv.ts:77:        .join(', ')}. Record the 4.1 release for the fab lot on the order's QA records & compliance tab first.`,
src/modules/tmpl/server/galv.ts:83:  lotNo: string | null;
src/modules/tmpl/server/galv.ts:95:  await ensureGalvLotNos();
src/modules/tmpl/server/galv.ts:96:  const lot = await prisma.galvLotNo.findUnique({ where: { challanId } });
src/modules/tmpl/server/galv.ts:121:    lotNo: lot?.lotNo ?? null,
src/modules/tmpl/server/qcEmail.ts:37:      { label: 'Lots awaiting 4.1 release', value: String(t.awaiting41) },
src/modules/tmpl/server/qcEmail.ts:41:    lots: ov.lots.map((l) => [`${l.lot}${l.heatNo ? ` / ${l.heatNo}` : ''}`, l.tcRoute, l.grade, l.chemical, l.mechanical, l.status]),
src/modules/tmpl/server/qcEmail.ts:63:  const body = ['Dear Sir / Madam,', '', `Please find attached the QC summary (checks, NCRs and RM lots) for PO ${o.poNumber}.`, '', 'Thanking you,', 'For Ceebuil
src/modules/tmpl/server/rm.ts:5:import { heatsForLots } from '@/lib/tmpl/rules';
src/modules/tmpl/server/rm.ts:8: * FAC-02 partials: heat no. read by AI from the TC is filled back into the inward lots (lots without a heat
src/modules/tmpl/server/rm.ts:12:/** Fill the receipt's lots from one TC's heats. Returns the lots filled. */
src/modules/tmpl/server/rm.ts:13:export async function fillHeatsFromTc(tcId: number, user: AuthUser | { name: string }): Promise<{ filled: number; lots: string[] }> {
src/modules/tmpl/server/rm.ts:14:  const tc = await prisma.rmTcDoc.findUnique({ where: { id: tcId }, include: { heats: { select: { id: true, heatNo: true, sectionLabel: true, lotId: true } } } });
src/modules/tmpl/server/rm.ts:16:  const lots = await prisma.rmReceiptLot.findMany({ where: { receiptId: tc.receiptId }, select: { id: true, heatNo: true, sectionLabel: true, sectionKey: true } });
src/modules/tmpl/server/rm.ts:17:  const fills = heatsForLots(lots, tc.heats);
src/modules/tmpl/server/rm.ts:18:  if (!fills.length) return { filled: 0, lots: [] };
src/modules/tmpl/server/rm.ts:22:      await tx.rmReceiptLot.update({ where: { id: f.lotId }, data: { heatNo: f.heatNo } });
src/modules/tmpl/server/rm.ts:23:      const h = tc.heats.find((x) => x.heatNo === f.heatNo && !x.lotId);
src/modules/tmpl/server/rm.ts:24:      if (h) await tx.rmTcHeat.update({ where: { id: h.id }, data: { lotId: f.lotId } });
src/modules/tmpl/server/rm.ts:25:      await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: f.lotId, fieldName: 'heat_no', oldValue: null, newValue: `${f.heatNo} (from TC #${tcId}
src/modules/tmpl/server/rm.ts:28:  const lm = new Map(lots.map((l) => [l.id, l.sectionLabel ?? l.sectionKey]));
src/modules/tmpl/server/rm.ts:29:  return { filled: fills.length, lots: fills.map((f) => `${lm.get(f.lotId)}: ${f.heatNo}`) };
src/modules/tmpl/server/rm.ts:37:  for (const t of tcs) out.push(...(await fillHeatsFromTc(t.id, user)).lots);
src/modules/tmpl/server/settings.ts:9: * galvanising lot prefix / start date, zinc vs norm tolerance, pick-up band, own-vehicle trips per day,
src/modules/tmpl/server/settings.ts:15:  galvLotFrom: string;
src/modules/tmpl/server/settings.ts:30:  galvLotFrom: '2026-12-01',
src/modules/tmpl/server/settings.ts:48:    galvLotFrom: s.galvLotFrom.toISOString().slice(0, 10),
src/modules/tmpl/server/settings.ts:78:  const from = String(input.galvLotFrom ?? before.galvLotFrom);
src/modules/tmpl/server/settings.ts:79:  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new UserError('Lot numbering from: give a date.');
src/modules/tmpl/server/settings.ts:85:    galvLotFrom: new Date(`${from}T00:00:00Z`),
src/modules/tmpl/server/settings.ts:100:    const after: Record<string, unknown> = { ...data, galvLotFrom: from };
src/modules/tmpl/ui/TmplSettingsCard.tsx:22:        <L label="Galvanising lot prefix"><input name="galvLotPrefix" defaultValue={s.galvLotPrefix} className={field} /></L>
src/modules/tmpl/ui/TmplSettingsCard.tsx:23:        <L label="Lot numbering from (OUT challan date)"><input name="galvLotFrom" type="date" defaultValue={s.galvLotFrom} className={field} /></L>
src/modules/vendor/server/master.ts:70:  lots: number;
src/modules/vendor/server/master.ts:77:/** Performance of every vendor (or one): receipts, discrepancies, rejected lots, delay, debit, response. */
src/modules/vendor/server/master.ts:84:    ), lot AS (
src/modules/vendor/server/master.ts:86:      FROM rec JOIN rm_receipt_lots l ON l.receipt_id = rec.id LEFT JOIN rm_indent_lines il ON il.id = l.indent_line_id
src/modules/vendor/server/master.ts:94:      coalesce(lt.lots, 0) AS lots, coalesce(lt.rej, 0) AS "lotsRejected", lt.delay AS "avgDelay", nt.debit, nt.resp AS "avgResp"
src/modules/vendor/server/master.ts:96:    LEFT JOIN (SELECT vendor_id, count(*)::int AS lots, count(*) FILTER (WHERE decision = 'REJECTED')::int AS rej, avg(delay)::float AS delay FROM lot GROUP BY v
src/modules/vendor/server/master.ts:100:    const stats: VendorStats = { receipts: r.receipts, receiptsWithDiscrepancy: r.receiptsDisc, lots: r.lots, lotsRejected: r.lotsRejected, avgDelayDays: r.avgD
src/modules/vendor/server/master.ts:105:      lots: r.lots,
src/modules/vendor/server/master.ts:116:const EMPTY_PERF: VendorPerf = { receipts: 0, receiptsWithDiscrepancy: 0, discrepancyPct: null, lots: 0, lotsRejected: 0, avgDelayDays: null, debitValue: null, 
src/modules/vendor/server/notices.ts:13:import { reminderDue, runReceiptChecks, worstDecision, type CheckItem, type LotIn, type PoLineIn } from '@/lib/vendor/checks';
src/modules/vendor/server/notices.ts:71:  const earlier = await db.rmReceiptLot.findMany({
src/modules/vendor/server/notices.ts:134:  lots: LotIn[];
src/modules/vendor/server/notices.ts:141:  const items = runReceiptChecks({ date: r.date, millTc: r.millTc, invoiceRate: r.invoiceRate, bundlingOk: r.bundlingOk, spacersOk: r.spacersOk }, r.lots, ctx.
src/modules/vendor/server/notices.ts:272:  const r = await prisma.rmReceipt.findUnique({ where: { id: receiptId }, include: { lots: { orderBy: { id: 'asc' } } } });
src/modules/vendor/server/notices.ts:274:  const weighed = await import('@/modules/rm/server/receiptWeight').then((m) => m.weighedKgOf(r.lots.map((l) => l.id))).catch(() => new Map<number, number>());
src/modules/vendor/server/notices.ts:295:      lots: r.lots.map((l) => ({
src/modules/vendor/server/notices.ts:349:  lotId: i.lotId,
src/modules/vendor/server/notices.ts:423:      const lotIds = n.items.filter((i) => (num(i.debitAmount) ?? 0) > 0 && i.lotId).map((i) => i.lotId!);
src/modules/vendor/server/notices.ts:424:      for (const id of lotIds) {
src/modules/vendor/server/notices.ts:425:        const lot = await tx.rmReceiptLot.findUnique({ where: { id }, select: { debitNoteNo: true } });
src/modules/vendor/server/notices.ts:426:        if (lot && !lot.debitNoteNo) {
src/modules/vendor/server/notices.ts:427:          await tx.rmReceiptLot.update({ where: { id }, data: { debitNoteNo: dnNo } });
src/modules/vendor/server/notices.ts:428:          await tx.editLog.create({ data: { tableName: 'rm_receipt_lots', recordId: id, fieldName: 'debit_note_no', oldValue: null, newValue: dnNo, ...auditUse
src/modules/vendor/types.ts:21:  lots: number;
src/modules/vendor/ui/VendorDetailPage.tsx:85:          <Kpi label="Lots rejected" value={p.lotsRejected} href={id ? drillHref('vendor-rejected', `/admin/vendors/${id}`, { vendor: id }) : undefined} /
src/modules/vendor/ui/VendorNoticesPanel.tsx:12:const DEC_TEXT: Record<string, string> = { REJECTED: 'Rejected – whole size lot', ON_HOLD: 'On hold', ACCEPTED_DEBIT: 'Accepted with debit' };
src/modules/vendor/ui/VendorNoticesPanel.tsx:39:        Every receipt is checked against its PO line at entry: length below ordered (reject the size lot), above ordered + agreed tolerance (D20 debit),
src/modules/vendor/ui/VendorNoticesPanel.tsx:67:              {can(role, 'lot.decide') && n.status !== 'CLOSED' && <Button onClick={() => setClosing(n)}>Outcome…</Button>}
src/modules/vendor/ui/VendorNoticesPanel.tsx:152:        {outcome === 'DEBIT_NOTE' && <p className="text-xs text-slate-600">A debit note PDF ({rs(n.debitAmount)} before GST) is generated, mailed to th
src/modules/vendor/ui/VendorsPage.tsx:69:                  {['Code', 'Vendor', 'Type', 'Status', 'To fill in', 'GSTIN', 'State', 'Mobile / WhatsApp', 'Quality e-mail', 'Supplies', 'Receipts', 'Discrep
src/modules/vendor/ui/VendorsPage.tsx:111:        <p className="mt-2 text-[11px] text-slate-500">Score (0–100, auto): receipts with discrepancy, lots rejected, delay vs delivery schedule and respons
```

## 3. Database (not dropped / renamed – for your decision later)

Tables: rm_receipt_lots, rm_lot_allocations, rm_lot_reviews, galv_lot_links, galv_lot_nos, qa_fab_lot_releases, lot_test_manual, stock_lot_grades, ready_stock_lots, register_planning_lots, additional_supply_lots, additional_supply_lot_lines.

Columns: lot_id, lot_type, lot_label, lot_no, lot_key, lot_pcs, lot_ref, lot_from, lot_to, galv_lot_from, galv_lot_prefix, plan_settings.rm_small_lot_purchaser.

```
760:  rmSmallLotPurchaser   String   @default("Pandeyji") @map("rm_small_lot_purchaser")
849:// RM received against an order (GRN). Each lot = one section + measured length + nos.
881:  lots RmReceiptLot[]
901:  // Decided per lot by the auto-mapping, Admin can override with a remark.
913:  // PO (indent) line the lot was received against; null = matched on section + ordered length.
917:  @@map("rm_receipt_lots")
1709:  // STOCK (store offcut / spare bar) | RECEIPT (accepted RM lot) | NEW_RM (material still to come)
1881:  // Null for a store-stock lot record (stock is not order-bound).
1887:  // RM_LOT (rm_receipt_lots.id) | STOCK (rm_store_stock.id) | FAB_LOT (galv challan OUT) |
1889:  lotType            String    @map("lot_type")
1890:  lotId              Int?      @map("lot_id")
1891:  lotLabel           String?   @map("lot_label")
1912:  @@index([lotType, lotId], map: "qa_records_lot_idx")
1981:// Inspection call process (GM Puja Agarwal, 28-11-2026). A call offers a lot (marks + qty) of
2012:  // Projected date the lot is ready (editable) and the date offered in the letter.
2123:// One planning lot (PLANING NO) against one PO, with its MC.
2148:  @@unique([source, planningNo, poNumber], map: "register_lots_key")
2149:  @@index([orderId], map: "register_lots_order_idx")
2150:  @@map("register_planning_lots")
2153:// One sheet row (one BOM mark of one planning lot, for one PO after splitting multi-PO cells).
2160:  lotId               Int                 @map("lot_id")
2161:  lot                 RegisterPlanningLot @relation(fields: [lotId], references: [id], onDelete: Cascade)
2253:  @@index([lotId], map: "register_lines_lot_idx")
3356:  lotId            Int?         @map("lot_id")
4063:  lotType               String    @map("lot_type")
4064:  lotId                 Int?      @map("lot_id")
4065:  lotLabel              String?   @map("lot_label")
4091:// QAP hold point 4.1 released per fab lot (marks + pieces) before the galvanising OUT challan.
4105:  @@index([orderId], map: "qa_fab_lot_releases_order_idx")
4106:  @@map("qa_fab_lot_releases")
4110:// Galvanising lot link: IN challan (trip) against its OUT challan (lot), black kg returned + galv kg received.
4122:  @@unique([outChallanId, inChallanId], map: "galv_lot_links_pair_key")
4123:  @@index([inChallanId], map: "galv_lot_links_in_idx")
4124:  @@map("galv_lot_links")
4127:// Zinc issued by Ceebuild to a galvaniser (kg, rate, against a lot / challan).
4135:  lotRef        String?  @map("lot_ref")
4259:// Production asks, Admin decides (Puja 28-11-2026, Satya's role): lot reject / accept above the scrap limit,
4290:// an approved / Admin-direct soft delete of a stores entry (rm_store_stock, rm_receipt_lots) or a production entry
4317:// Mark-wise packing list + weight list per inspection lot / DI / dispatch (Puja 28-11-2026).
4787:  lotId          Int       @unique @map("lot_id")
4796:  @@map("rm_lot_reviews")
4841:  lotId        Int?     @map("lot_id")
4943:  lotPcs        Int      @map("lot_pcs")
5070:  lotNo         String?   @map("lot_no")
5126:  lotType                     String   @map("lot_type")
5127:  lotId                       Int      @map("lot_id")
5136:  @@unique([lotType, lotId])
5137:  @@map("stock_lot_grades")
5217:// maintenance (PM templates, daily job card, breakdown tickets = machine_breakdowns), tool life, lot test manual.
5321:  lotFrom    Int    @map("lot_from")
5322:  lotTo      Int?   @map("lot_to")
5326:  @@unique([standard, level, lotFrom], map: "sampling_plan_rows_key")
5477:  slNo          Int      @unique(map: "lot_test_manual_sl_key") @map("sl_no")
5486:  @@map("lot_test_manual")
8341:  lotType         String      @default("ORDER") @map("lot_type")
8385:  lotType          String    @map("lot_type")
8386:  lotId            Int?      @map("lot_id")
8387:  lotLabel         String?   @map("lot_label")
8389:  // Piece / joint / sample / batch / assembly reference within the lot
8415:  @@index([lotType, lotId])
8716:// WP13 / WP14: galvanising G-nn lots, zinc / pick-up / trips settings, marker dot, QC Email PDF, stores
8721:  galvLotPrefix         String   @default("G-") @map("galv_lot_prefix")
8722:  galvLotFrom           DateTime @default(dbgenerated("'2026-12-01'::date")) @map("galv_lot_from") @db.Date
8740:  lotNo         String   @unique(map: "galv_lot_nos_lot_no_key") @map("lot_no")
8745:  @@map("galv_lot_nos")
9052:// Daily snapshot of the expected completion date per order / delivery lot (scheduler job
9058:  // o<orderId> = Full PO, di<id> = a dispatch instruction lot (same keys as Home → Deliveries at risk).
9059:  lotKey       String    @map("lot_key")
9060:  lotLabel     String    @map("lot_label")
9072:  @@unique([orderId, lotKey, snapDate])
9082:  lotKey         String    @map("lot_key")
9083:  lotLabel       String?   @map("lot_label")
9730:  @@map("ready_stock_lots")
```
