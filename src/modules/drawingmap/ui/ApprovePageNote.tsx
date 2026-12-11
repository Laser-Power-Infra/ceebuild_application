import { tr, type Lang } from '@/lib/ui/hub';

/**
 * Body of "Indent lines to approve" (/planning/indent/approve and the Factory entry "Approve" tab) since Puja 11-12-2026
 * (rule 230: "drafts – indents not issued – must not appear in Indent lines to approve"). The page lists issued indents
 * only; a line is approved only before the issue (the issue needs every line approved, and an issued indent is never
 * changed), so nothing is left to approve here – a draft's lines are approved on its order's RM Indent tab. Server-safe.
 */
export function ApprovePageNote({ lang = 'en' }: { lang?: Lang }) {
  return (
    <div className="grid gap-2 text-sm">
      <p>
        <b>{tr(lang, 'Nothing to approve on issued indents.', 'जारी इंडेंट पर अप्रूव के लिए कुछ नहीं।')}</b>{' '}
        {tr(
          lang,
          'Indent lines are approved before the indent is issued – on the order’s own RM Indent tab (Draft – not issued › Validate lines › Lines to approve: Accept, Fix line, Run auto-approve). Drafts are not listed here (Puja 11-12-2026); an issued indent is never changed.',
          'इंडेंट लाइन जारी करने से पहले ऑर्डर के RM Indent टैब पर अप्रूव होती हैं (ड्राफ्ट – Validate lines)। ड्राफ्ट यहाँ नहीं दिखते; जारी इंडेंट बदला नहीं जाता।',
        )}
      </p>
      <p className="small muted">
        <a className="lnk" href="/planning/indent">
          {tr(lang, 'RM indent – issued indents', 'RM इंडेंट – जारी इंडेंट')} →
        </a>{' '}
        ·{' '}
        <a className="lnk" href="/factory/drawing-validation">
          {tr(lang, 'Production drawings to validate', 'पार्ट ड्रॉइंग वैलिडेट')} →
        </a>
      </p>
    </div>
  );
}
