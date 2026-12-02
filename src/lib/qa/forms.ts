// QA record formats (Satya's request for standard QC formats, Puja 01-12-2026). Pure: used by the
// server, the entry form and the printable / blank formats. Minimal first version: header fields and
// a table of readings per format. F-numbers follow Puja's QAP Rev 3 numbering (F-01 incoming, F-02 layout /
// cutting / drilling, F-03 fit-up, F-04 weld, F-07 galvanizing, F-08 final + DCC); the parameter formats
// F-01..F-10 printed from QAP line data are in src/lib/qa/qapParams.ts.

export type QaLotType = 'RM_LOT' | 'STOCK' | 'FAB_LOT' | 'GALV_LOT' | 'CONSIGNMENT' | 'ORDER';

export const LOT_TYPE_LABEL: Record<QaLotType, string> = {
  RM_LOT: 'RM receipt lot',
  STOCK: 'Store stock lot',
  FAB_LOT: 'Fab lot (galv OUT challan)',
  GALV_LOT: 'Galv lot (galv IN challan)',
  CONSIGNMENT: 'Consignment (dispatch)',
  ORDER: 'Whole order',
};

export type QaFormKey = 'RM_INCOMING' | 'BOUGHT_OUT' | 'MILL_TC' | 'NABL_REPORT' | 'STAGE' | 'GALVANIZING' | 'FINAL' | 'DISPATCH_CLEARANCE';

export type QaStage = 'CUTTING' | 'DRILLING' | 'FIT_UP' | 'WELDING' | 'DPT';

export const STAGES: { key: QaStage; label: string; qapSl: string }[] = [
  { key: 'CUTTING', label: 'Marking and cutting', qapSl: '2.3' },
  { key: 'DRILLING', label: 'Drilling / notching / bending', qapSl: '2.4' },
  { key: 'FIT_UP', label: 'Fit-up', qapSl: '2.6' },
  { key: 'WELDING', label: 'Welding (weld length + fillet size)', qapSl: '3.1' },
  { key: 'DPT', label: 'Dye penetrant test (DPT)', qapSl: '3.3' },
];

export interface QaField {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date';
  unit?: string;
  /** Picked from the F-09 calibration register (instrument no.). */
  instrument?: boolean;
}

export interface QaFormDef {
  key: QaFormKey;
  formNo: string;
  title: string;
  qapSl: string;
  /** Lots this record may be raised against (first = default). */
  lotTypes: QaLotType[];
  /** A file (scan / lab report / certificate) must be attached for the record to count. */
  fileRequired: boolean;
  header: QaField[];
  /** Columns of the readings table (STAGE: per stage, see stageColumns). */
  columns: QaField[];
}

const RESULT: QaField = { key: 'result', label: 'OK / Not OK' };

export const STAGE_COLUMNS: Record<QaStage, QaField[]> = {
  CUTTING: [
    { key: 'markNo', label: 'Mark no.' },
    { key: 'drgLength', label: 'Drawing length', type: 'number', unit: 'mm' },
    { key: 'actLength', label: 'Actual length', type: 'number', unit: 'mm' },
    { key: 'squareness', label: 'End squareness / burr' },
    { key: 'pcs', label: 'Pcs checked', type: 'number' },
    RESULT,
  ],
  DRILLING: [
    { key: 'markNo', label: 'Mark no.' },
    { key: 'holeDia', label: 'Hole dia req / act', unit: 'mm' },
    { key: 'pitch', label: 'Pitch / gauge req / act', unit: 'mm' },
    { key: 'edgeDist', label: 'Edge distance', unit: 'mm' },
    { key: 'notchBend', label: 'Notch / bend angle' },
    { key: 'pcs', label: 'Pcs checked', type: 'number' },
    RESULT,
  ],
  FIT_UP: [
    { key: 'markNo', label: 'Mark no.' },
    { key: 'dimension', label: 'Overall dimension req / act', unit: 'mm' },
    { key: 'rootGap', label: 'Root gap', unit: 'mm' },
    { key: 'alignment', label: 'Alignment / squareness' },
    RESULT,
  ],
  WELDING: [
    { key: 'markNo', label: 'Mark no.' },
    { key: 'joint', label: 'Joint no.' },
    { key: 'weldLenReq', label: 'Weld length req', type: 'number', unit: 'mm' },
    { key: 'weldLenAct', label: 'Weld length act', type: 'number', unit: 'mm' },
    { key: 'filletReq', label: 'Fillet size req', type: 'number', unit: 'mm' },
    { key: 'filletAct', label: 'Fillet size act', type: 'number', unit: 'mm' },
    { key: 'visual', label: 'Visual (undercut, porosity, spatter)' },
    { key: 'welder', label: 'Welder' },
    RESULT,
  ],
  DPT: [
    { key: 'markNo', label: 'Mark no.' },
    { key: 'joint', label: 'Joint no.' },
    { key: 'indication', label: 'Indication (none / linear / rounded)' },
    { key: 'batch', label: 'Penetrant / developer batch' },
    RESULT,
  ],
};

export const QA_FORMS: QaFormDef[] = [
  {
    key: 'RM_INCOMING',
    formNo: 'F-01',
    title: 'Raw material incoming inspection',
    qapSl: '1.3',
    lotTypes: ['RM_LOT', 'STOCK'],
    fileRequired: false,
    header: [
      { key: 'supplier', label: 'Supplier' },
      { key: 'invoiceNo', label: 'Invoice / challan no.' },
      { key: 'heatNo', label: 'Heat no.' },
      { key: 'make', label: 'Make (standard make as per IS 2062)' },
      { key: 'tcNo', label: 'Mill TC no.' },
      { key: 'instrument', label: 'Instrument no. (F-09)', instrument: true },
    ],
    columns: [
      { key: 'section', label: 'Section' },
      { key: 'nominal', label: 'Nominal size', unit: 'mm' },
      { key: 'measured', label: 'Measured size', unit: 'mm' },
      { key: 'lengthMm', label: 'Length', type: 'number', unit: 'mm' },
      { key: 'stdKgM', label: 'Std kg/m', type: 'number' },
      { key: 'actKgM', label: 'Actual kg/m', type: 'number' },
      { key: 'surface', label: 'Surface (lamination, pitting, rust)' },
      RESULT,
    ],
  },
  {
    key: 'BOUGHT_OUT',
    formNo: 'F-01',
    title: 'Bought-out item inspection (incl. cut plates 1.10)',
    qapSl: '1.6',
    lotTypes: ['ORDER'],
    fileRequired: false,
    header: [
      { key: 'supplier', label: 'Supplier' },
      { key: 'invoiceNo', label: 'Invoice / challan no.' },
      { key: 'tcNo', label: 'TC no.' },
    ],
    columns: [
      { key: 'item', label: 'Item' },
      { key: 'size', label: 'Size / grade' },
      { key: 'qty', label: 'Qty', type: 'number' },
      { key: 'make', label: 'Make' },
      { key: 'coating', label: 'Coating', unit: 'µm' },
      { key: 'visual', label: 'Visual / thread' },
      RESULT,
    ],
  },
  {
    key: 'MILL_TC',
    formNo: 'TC',
    title: 'Mill test certificate (lot traceability)',
    qapSl: '1.1',
    lotTypes: ['STOCK', 'RM_LOT'],
    fileRequired: true,
    header: [
      { key: 'make', label: 'Make' },
      { key: 'heatNo', label: 'Heat no.' },
      { key: 'grade', label: 'Grade' },
    ],
    columns: [],
  },
  {
    key: 'NABL_REPORT',
    formNo: 'LAB',
    title: 'NABL lab test report (steel without traceable TC)',
    qapSl: '1.2',
    lotTypes: ['STOCK', 'RM_LOT'],
    fileRequired: true,
    header: [
      { key: 'lab', label: 'NABL lab' },
      { key: 'heatNo', label: 'Heat no. / tag' },
      { key: 'grade', label: 'Grade found' },
    ],
    columns: [
      { key: 'property', label: 'Property (C, Mn, S, P, CE, UTS, YS, El.)' },
      { key: 'required', label: 'Required' },
      { key: 'found', label: 'Found' },
      RESULT,
    ],
  },
  {
    key: 'STAGE',
    formNo: 'F-02',
    title: 'Stage-wise process inspection',
    qapSl: '2.3',
    lotTypes: ['ORDER', 'FAB_LOT'],
    fileRequired: false,
    header: [
      { key: 'drawingNo', label: 'Drawing no. / rev' },
      { key: 'machine', label: 'Machine' },
      { key: 'instrument', label: 'Instrument no. (F-09)', instrument: true },
    ],
    columns: [],
  },
  {
    key: 'GALVANIZING',
    formNo: 'F-07',
    title: 'Galvanizing inspection (coating, Preece, stripping)',
    qapSl: '5.4',
    lotTypes: ['GALV_LOT'],
    fileRequired: true,
    header: [
      { key: 'galvaniser', label: 'Galvaniser' },
      { key: 'requiredMicron', label: 'Required mean coating', unit: 'µm' },
      { key: 'gauge', label: 'Coating gauge no. (F-09)', instrument: true },
      { key: 'preeceDips', label: 'Preece test: dips withstood (NABL)' },
      { key: 'preeceResult', label: 'Preece result' },
      { key: 'strippingGsm', label: 'Stripping test: coating mass', unit: 'g/m²' },
      { key: 'strippingResult', label: 'Stripping result' },
      { key: 'labReportNo', label: 'NABL report no.' },
    ],
    columns: [
      { key: 'markNo', label: 'Mark no.' },
      { key: 'r1', label: 'Reading 1', type: 'number', unit: 'µm' },
      { key: 'r2', label: 'Reading 2', type: 'number', unit: 'µm' },
      { key: 'r3', label: 'Reading 3', type: 'number', unit: 'µm' },
      { key: 'r4', label: 'Reading 4', type: 'number', unit: 'µm' },
      { key: 'r5', label: 'Reading 5', type: 'number', unit: 'µm' },
      { key: 'appearance', label: 'Appearance / adhesion' },
      RESULT,
    ],
  },
  {
    key: 'FINAL',
    formNo: 'F-08',
    title: 'Final inspection',
    qapSl: '7.1',
    lotTypes: ['ORDER', 'CONSIGNMENT', 'GALV_LOT'],
    fileRequired: false,
    header: [
      { key: 'packingList', label: 'Packing list no.' },
      { key: 'instrument', label: 'Instrument no. (F-09)', instrument: true },
    ],
    columns: [
      { key: 'markNo', label: 'Mark no.' },
      { key: 'qty', label: 'Qty', type: 'number' },
      { key: 'dimensions', label: 'Dimensions vs drawing' },
      { key: 'coating', label: 'Coating / appearance' },
      { key: 'marking', label: 'Piece marking' },
      RESULT,
    ],
  },
  {
    key: 'DISPATCH_CLEARANCE',
    formNo: 'F-08',
    title: 'Dispatch clearance (DCC / MDCC)',
    qapSl: '7.1',
    lotTypes: ['CONSIGNMENT', 'ORDER'],
    fileRequired: true,
    header: [
      { key: 'dccNo', label: 'DCC / MDCC no.' },
      { key: 'issuedBy', label: 'Issued by' },
      { key: 'invoiceNo', label: 'Invoice no.' },
    ],
    columns: [
      { key: 'markNo', label: 'Mark no.' },
      { key: 'qty', label: 'Qty cleared', type: 'number' },
      { key: 'kg', label: 'Weight', type: 'number', unit: 'kg' },
    ],
  },
];

export const formDef = (key: string): QaFormDef | undefined => QA_FORMS.find((f) => f.key === key);

/** Stage-wise records print on the QAP format of their clause: F-02 layout / cutting / drilling, F-03 fit-up, F-04 weld. */
export const STAGE_FORM_NO: Record<QaStage, string> = { CUTTING: 'F-02', DRILLING: 'F-02', FIT_UP: 'F-03', WELDING: 'F-04', DPT: 'F-04' };

export function formNoFor(form: QaFormDef | undefined, stage?: string | null): string {
  if (!form) return '';
  if (form.key === 'STAGE' && stage && stage in STAGE_FORM_NO) return STAGE_FORM_NO[stage as QaStage];
  return form.formNo;
}

export function columnsFor(form: QaFormDef, stage?: string | null): QaField[] {
  if (form.key === 'STAGE') return STAGE_COLUMNS[(stage as QaStage) ?? 'CUTTING'] ?? STAGE_COLUMNS.CUTTING;
  return form.columns;
}

/** Mean of the coating readings of one galvanizing row (blank readings skipped). */
export function coatingMean(row: Record<string, unknown>): number | null {
  const v = ['r1', 'r2', 'r3', 'r4', 'r5'].map((k) => Number(row[k])).filter((n) => Number.isFinite(n) && n > 0);
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
}

/** F-09: calibration status of an instrument on a day (yyyy-mm-dd). */
export function calibrationStatus(i: { dueDate: string | null; hasCert: boolean; active: boolean }, today: string): 'OK' | 'DUE_SOON' | 'OVERDUE' | 'NO_CERT' | 'INACTIVE' {
  if (!i.active) return 'INACTIVE';
  if (!i.dueDate) return 'NO_CERT';
  if (i.dueDate < today) return 'OVERDUE';
  if (!i.hasCert) return 'NO_CERT';
  const soon = new Date(Date.parse(`${today}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  return i.dueDate <= soon ? 'DUE_SOON' : 'OK';
}

export interface InstrumentFact {
  instrumentNo: string;
  name?: string;
  active: boolean;
  dueDate: string | null;
}

/** An instrument may be picked on a record of that date: in the register, active, due date not passed. */
export function instrumentUsable(i: InstrumentFact | undefined, onDate: string): boolean {
  return !!i && i.active && !!i.dueDate && i.dueDate >= onDate;
}

/**
 * Instruments named on a record that are not usable on the record date (F-09, Puja 01-12-2026: "an
 * instrument past its calibration due date cannot be selected"). Blank fields are fine.
 */
export function instrumentProblems(form: QaFormDef, header: Record<string, string | undefined>, instruments: InstrumentFact[], onDate: string): string[] {
  const byNo = new Map(instruments.map((i) => [i.instrumentNo.trim().toUpperCase(), i]));
  const out: string[] = [];
  for (const f of form.header.filter((h) => h.instrument)) {
    const no = String(header[f.key] ?? '').trim();
    if (!no) continue;
    const i = byNo.get(no.toUpperCase());
    if (!i) out.push(`${no}: not in the F-09 calibration register`);
    else if (!i.active) out.push(`${no}: inactive in the F-09 register`);
    else if (!i.dueDate) out.push(`${no}: no calibration due date in F-09`);
    else if (i.dueDate < onDate) out.push(`${no}: calibration due ${i.dueDate} – past due on ${onDate}`);
  }
  return out;
}
