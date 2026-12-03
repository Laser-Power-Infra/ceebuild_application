import { NextResponse } from 'next/server';
import { hiddenRules } from '@/lib/moduleVisibility';

export const dynamic = 'force-dynamic';

/** Spec-only view (CEEBUILD_SPEC_ONLY): hidden page routes, for the sidebar on the client-rendered dashboard (`/`). */
export async function GET() {
  return NextResponse.json({ hidden: hiddenRules() });
}
