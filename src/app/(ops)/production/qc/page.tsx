import { redirect } from 'next/navigation';
import { queryOf } from '@/lib/ui/factoryScreens';

// Moved to the template route /factory/qc (Puja's UI templates rev 1, 02-12-2026); old links keep working (filters kept).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  redirect('/factory/qc' + queryOf(await searchParams));
}
