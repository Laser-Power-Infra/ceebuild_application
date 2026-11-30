import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

// Docket picker for "Add Item": docket no. + party, newest first, searched by either (no items, no prices).
export async function GET(req: Request) {
  try {
    const q = (new URL(req.url).searchParams.get('q') || '').trim().slice(0, 100);
    const where = q
      ? {
          docketNoQtnNo: { not: null },
          OR: [
            { docketNoQtnNo: { contains: q, mode: 'insensitive' as const } },
            { partyName: { contains: q, mode: 'insensitive' as const } },
          ],
        }
      : { docketNoQtnNo: { not: null } };
    const dockets = await prisma.dockerPartyName.findMany({
      where,
      select: { id: true, docketNoQtnNo: true, partyName: true },
      orderBy: { id: 'desc' },
      take: 30,
    });
    return NextResponse.json({ dockets });
  } catch (error) {
    console.error('Error fetching docket options:', error);
    return NextResponse.json({ error: 'Failed to fetch dockets' }, { status: 500 });
  }
}
