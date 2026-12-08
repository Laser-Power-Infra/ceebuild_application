import { redirect } from 'next/navigation';

// Folded into Stage entry (Puja 08-12-2026, Factory menu): the section-wise entries are under each line's "+ Entry".
export default function Page() {
  redirect('/receive?home=production');
}
