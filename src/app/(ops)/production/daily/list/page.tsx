import { EntryListPage } from '@/modules/production/ui/EntryListPage';

// Production entry list: date range / machine / order filters, per machine per day, done vs pending, Excel.
export const metadata = { title: 'Production Entries · Ceebuild' };

export default function Page() {
  return <EntryListPage />;
}
